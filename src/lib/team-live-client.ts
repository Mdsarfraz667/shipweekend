import { z } from "zod";
import { LIVE_POLL_TIMEOUT_MS, LIVE_VERSION_EVENT, type LiveClientTiming } from "@/config/live";

/**
 * Browser side of the live team page (F-17, D-029), without React so it can be unit tested
 * with a fake EventSource, a fake poll and a fake page visibility.
 */

export type LiveState = "connecting" | "live" | "reconnecting" | "polling" | "paused";

/** The part of EventSource this module uses (see `browserLiveSource`). */
export type LiveSource = {
  onOpen(callback: () => void): void;
  onError(callback: () => void): void;
  onVersion(callback: (data: string) => void): void;
  close(): void;
};

export type PageVisibility = {
  isHidden(): boolean;
  /** Calls `callback` on every visibility change; returns the unsubscribe function. */
  subscribe(callback: () => void): () => void;
};

export type ConnectOptions = {
  url: string;
  pollUrl: string;
  createSource: (url: string) => LiveSource;
  /** Asks once for the current version. Rejects on any answer that is not a version. */
  poll: (url: string, signal: AbortSignal) => Promise<string>;
  visibility: PageVisibility;
  onState: (state: LiveState) => void;
  /** Called when a version different from the last one arrives (never for the first). */
  onChange: () => void;
  timing: LiveClientTiming;
};

/** The server sends 32 lowercase hex characters; anything else is ignored. */
const versionSchema = z.string().regex(/^[0-9a-f]{32}$/);

/**
 * The version to keep after a message, and whether the page must refresh. Null when the
 * message is not a version (it is then ignored). The first version never refreshes.
 */
export function acceptVersion(previous: string | null, data: string): { version: string; changed: boolean } | null {
  const parsed = versionSchema.safeParse(data);
  if (!parsed.success) return null;
  return { version: parsed.data, changed: previous !== null && previous !== parsed.data };
}

type Timer = ReturnType<typeof setTimeout> | undefined;

/**
 * One page's connection: stream → reconnect with backoff → polling → stream again.
 * Exactly one of these holds while the tab is visible: a stream is open, a reconnect is
 * planned, or the page polls (then a stream may be tried on the side).
 */
class TeamLiveConnection {
  private source: LiveSource | null = null;
  private lastVersion: string | null = null;
  /** When the current stream delivered its first version; null before that. */
  private deliveringSince: number | null = null;
  /** Streams in a row that did not live long enough. */
  private failures = 0;
  /** Set while polling; aborting it ends the polling. */
  private polling: AbortController | null = null;
  private streamTimer: Timer;
  private watchdog: Timer;
  private pollTimer: Timer;
  private readonly unsubscribe: () => void;

  constructor(private readonly options: ConnectOptions) {
    this.unsubscribe = options.visibility.subscribe(() => this.onVisibility());
    this.onVisibility();
  }

  stop(): void {
    this.unsubscribe();
    this.suspend();
  }

  private onVisibility(): void {
    if (this.options.visibility.isHidden()) {
      this.suspend();
      this.options.onState("paused");
      return;
    }
    if (this.source || this.polling) return;
    if (this.failures >= this.options.timing.maxFailedStreams) this.startPolling();
    else this.openStream();
  }

  /** Closes the stream and stops every timer and request. */
  private suspend(): void {
    clearTimeout(this.streamTimer);
    this.closeSource();
    this.stopPolling();
  }

  private closeSource(): void {
    clearTimeout(this.watchdog);
    this.source?.close();
    this.source = null;
  }

  private openStream(): void {
    clearTimeout(this.streamTimer);
    const firstTry = this.lastVersion === null && this.failures === 0;
    if (!this.polling) this.options.onState(firstTry ? "connecting" : "reconnecting");
    const created = this.options.createSource(this.options.url);
    this.source = created;
    this.deliveringSince = null;
    // A stream that was replaced may still fire: only the current one counts.
    const whenCurrent = (action: () => void) => () => {
      if (this.source === created) action();
    };
    created.onVersion((data) => whenCurrent(() => this.onStreamVersion(data))());
    // While polling, an open stream proves nothing until it delivers a version.
    created.onOpen(whenCurrent(() => (this.polling ? undefined : this.options.onState("live"))));
    created.onError(whenCurrent(() => this.endStream(this.failures + 1)));
    this.watchdog = setTimeout(
      () => this.endStream(this.options.timing.maxFailedStreams),
      this.options.timing.firstVersionTimeoutMs,
    );
  }

  private onStreamVersion(data: string): void {
    if (!this.takeVersion(data) || this.deliveringSince !== null) return;
    this.deliveringSince = Date.now();
    clearTimeout(this.watchdog);
    this.watchdog = setTimeout(() => this.endStream(this.failures + 1), this.options.timing.streamDeadlineMs);
    if (!this.polling) return;
    this.stopPolling();
    this.options.onState("live");
  }

  /**
   * The stream is over: the server's time limit, a cut connection, an error answer or
   * silence. `failures` is the new count unless this stream lived long enough to reset it.
   * EventSource would reconnect by itself, but without backoff and without ever giving up.
   */
  private endStream(failures: number): void {
    const { healthyStreamMs, maxFailedStreams, reconnectBaseMs } = this.options.timing;
    const healthy = this.deliveringSince !== null && Date.now() - this.deliveringSince >= healthyStreamMs;
    this.closeSource();
    this.failures = healthy ? 0 : Math.min(failures, maxFailedStreams);
    if (this.polling) return this.planStreamRetry();
    if (this.failures >= maxFailedStreams) return this.startPolling();
    this.options.onState("reconnecting");
    const delay = reconnectBaseMs * 2 ** Math.max(0, this.failures - 1);
    this.streamTimer = setTimeout(() => this.openStream(), delay);
  }

  private planStreamRetry(): void {
    this.streamTimer = setTimeout(() => this.openStream(), this.options.timing.streamRetryMs);
  }

  private startPolling(): void {
    const controller = new AbortController();
    this.polling = controller;
    this.options.onState("reconnecting");
    this.planStreamRetry();
    void this.pollOnce(controller.signal);
  }

  private stopPolling(): void {
    clearTimeout(this.pollTimer);
    this.polling?.abort();
    this.polling = null;
  }

  /** The next poll is planned only after this one has finished: no pile-up. */
  private async pollOnce(signal: AbortSignal): Promise<void> {
    const version = await this.options.poll(this.options.pollUrl, signal).catch(() => null);
    if (signal.aborted) return;
    // A failed poll is shown in the status line and tried again at the next interval.
    const ok = version !== null && this.takeVersion(version);
    this.options.onState(ok ? "polling" : "reconnecting");
    this.pollTimer = setTimeout(() => void this.pollOnce(signal), this.options.timing.pollIntervalMs);
  }

  /** Remembers a version and reports a change. False when `data` is not a version. */
  private takeVersion(data: string): boolean {
    const accepted = acceptVersion(this.lastVersion, data);
    if (!accepted) {
      console.warn("[live] ignored an unexpected live update message");
      return false;
    }
    this.lastVersion = accepted.version;
    if (accepted.changed) this.options.onChange();
    return true;
  }
}

/** Keeps `onChange` informed until `stop()` is called. */
export function connectTeamLive(options: ConnectOptions): { stop: () => void } {
  const connection = new TeamLiveConnection(options);
  return { stop: () => connection.stop() };
}

/** Wraps the browser's EventSource. */
export function browserLiveSource(url: string): LiveSource {
  const source = new EventSource(url);
  return {
    onOpen: (callback) => source.addEventListener("open", () => callback()),
    onError: (callback) => source.addEventListener("error", () => callback()),
    onVersion: (callback) => source.addEventListener(LIVE_VERSION_EVENT, (event: MessageEvent<string>) => callback(event.data)),
    close: () => source.close(),
  };
}

const pollAnswerSchema = z.object({ version: z.string() });

/** One poll with `fetch`. Rejects on an error status, a timeout or an unexpected body. */
export async function browserLivePoll(url: string, signal: AbortSignal): Promise<string> {
  const response = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(LIVE_POLL_TIMEOUT_MS)]),
  });
  if (!response.ok) throw new Error(`Live version request failed with status ${response.status}.`);
  return pollAnswerSchema.parse(await response.json()).version;
}
