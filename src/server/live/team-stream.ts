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
};

const encoder = new TextEncoder();

/**
 * The SSE body of GET /api/teams/[id]/live (F-17, D-025). Sends the first version, then
 * checks every `checkIntervalMs` (the next check is scheduled only after the previous one
 * finished, so slow queries never pile up) and sends a new version only when it changed.
 * Ends itself after `maxDurationMs`, when the team disappears, or after a failed check.
 * Every timer and listener is released on any of those, and on abort or cancel.
 */
export function createTeamLiveStream(options: TeamStreamOptions): ReadableStream<Uint8Array> {
  const { limits, signal } = options;
  let lastVersion = options.firstVersion;
  let closed = false;
  let checkTimer: ReturnType<typeof setTimeout> | undefined;
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | undefined;

  function release(): void {
    closed = true;
    clearTimeout(checkTimer);
    clearInterval(heartbeatTimer);
    clearTimeout(deadlineTimer);
    signal.removeEventListener("abort", finish);
  }

  function finish(): void {
    if (closed) return;
    release();
    try {
      controllerRef?.close();
    } catch {
      // Already closed or errored by the runtime after a disconnect: nothing left to release.
    }
  }

  function send(text: string): void {
    if (!closed) controllerRef?.enqueue(encoder.encode(text));
  }

  async function check(): Promise<void> {
    try {
      const version = await options.loadVersion();
      if (closed) return;
      if (version === null) return finish();
      if (version !== lastVersion) {
        lastVersion = version;
        send(sseVersionEvent(version));
      }
      checkTimer = setTimeout(check, limits.checkIntervalMs);
    } catch (error) {
      if (closed) return;
      options.onError(error);
      finish();
    }
  }

  return new ReadableStream<Uint8Array>({
    start(controller) {
      controllerRef = controller;
      if (signal.aborted) return finish();
      signal.addEventListener("abort", finish, { once: true });
      send(sseRetry(limits.retryMs));
      send(sseVersionEvent(lastVersion));
      checkTimer = setTimeout(check, limits.checkIntervalMs);
      heartbeatTimer = setInterval(() => send(sseComment("heartbeat")), limits.heartbeatMs);
      deadlineTimer = setTimeout(finish, limits.maxDurationMs);
    },
    cancel() {
      release();
    },
  });
}
