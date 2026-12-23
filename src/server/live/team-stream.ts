import "server-only";
import type { LiveStreamLimits } from "@/config/live";
import { sseComment, sseRetry, sseVersionEvent } from "@/lib/live-version";

export type LoadVersion = () => Promise<string | null>;

export type TeamStreamOptions = {
  /** Version read before the response started (sent as the first event). */
  firstVersion: string;
  loadVersion: LoadVersion;
  limits: LiveStreamLimits;
  /** The request's abort signal: fires when the browser goes away. */
  signal: AbortSignal;
  /** Called once with the error when a version check fails; must not log team content. */
  onError: (error: unknown) => void;
  /** Called exactly once, however the stream ends: time limit, disconnect, cancel or error. */
  onRelease?: () => void;
};

const encoder = new TextEncoder();

/** The state of one open stream: its timers, the last version sent, and its controller. */
class TeamLiveStreamState {
  private lastVersion: string;
  private closed = false;
  private checkTimer: ReturnType<typeof setTimeout> | undefined;
  private heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  private deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  private controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  private readonly onAbort = () => this.finish();

  constructor(private readonly options: TeamStreamOptions) {
    this.lastVersion = options.firstVersion;
  }

  start(controller: ReadableStreamDefaultController<Uint8Array>): void {
    const { limits, signal } = this.options;
    this.controller = controller;
    if (signal.aborted) return this.finish();
    signal.addEventListener("abort", this.onAbort, { once: true });
    this.send(sseRetry(limits.retryMs));
    this.send(sseVersionEvent(this.lastVersion));
    if (this.closed) return;
    this.scheduleCheck();
    this.heartbeatTimer = setInterval(() => this.send(sseComment("heartbeat")), limits.heartbeatMs);
    this.deadlineTimer = setTimeout(() => this.finish(), limits.maxDurationMs);
  }

  /** Stops every timer and listener. Safe to call more than once. */
  release(): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.checkTimer);
    clearInterval(this.heartbeatTimer);
    clearTimeout(this.deadlineTimer);
    this.options.signal.removeEventListener("abort", this.onAbort);
    this.options.onRelease?.();
  }

  private finish(): void {
    if (this.closed) return;
    this.release();
    try {
      this.controller?.close();
    } catch {
      // Already closed or errored by the runtime after a disconnect: nothing left to release.
    }
  }

  private send(text: string): void {
    if (this.closed) return;
    try {
      this.controller?.enqueue(encoder.encode(text));
    } catch {
      // The runtime closed or errored the stream without telling us: nobody is reading.
      this.release();
    }
  }

  /** The next check is planned only after the previous one finished: no pile-up. */
  private scheduleCheck(): void {
    this.checkTimer = setTimeout(() => void this.check(), this.options.limits.checkIntervalMs);
  }

  private async check(): Promise<void> {
    try {
      const version = await this.options.loadVersion();
      if (this.closed) return;
      if (version === null) return this.finish();
      if (version !== this.lastVersion) {
        this.lastVersion = version;
        this.send(sseVersionEvent(version));
      }
      if (!this.closed) this.scheduleCheck();
    } catch (error) {
      if (this.closed) return;
      this.options.onError(error);
      this.finish();
    }
  }
}

/**
 * The SSE body of GET /api/teams/[id]/live (F-17, D-025). Sends the first version, then
 * checks every `checkIntervalMs` and sends a new version only when it changed.
 * Ends itself after `maxDurationMs`, when the team disappears, or after a failed check.
 * Every timer and listener is released on any of those, and on abort or cancel.
 */
export function createTeamLiveStream(options: TeamStreamOptions): ReadableStream<Uint8Array> {
  const state = new TeamLiveStreamState(options);
  return new ReadableStream<Uint8Array>({
    start: (controller) => state.start(controller),
    cancel: () => state.release(),
  });
}
