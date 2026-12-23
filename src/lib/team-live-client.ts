import { z } from "zod";
import { LIVE_POLL_TIMEOUT_MS, LIVE_VERSION_EVENT, type LiveClientTiming } from "@/config/live";
import { createLogger } from "@/lib/logger";

const log = createLogger("live");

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
  /** From 0 up to 1, like Math.random: spreads the delays (`timing.jitterRatio`). */
  random: () => number;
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
  /** When the next stream is due while polling. Kept while the tab is hidden. */
  private streamRetryAt: number | null = null;
  /** A failed poll was already reported; reset by one that works. */
  private pollFailureReported = false;
  private streamTimer: Timer;
  /** Runs while a stream that ended normally is being replaced and the page still says "Live". */
  private graceTimer: Timer;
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
    if (this.streamWasHealthy()) this.failures = 0;
    // We cut this try short, the network did not: when polling resumes, try again at once.
    else if (this.source) this.streamRetryAt = Date.now();
    clearTimeout(this.streamTimer);
    this.endGrace();
    this.closeSource();
    this.stopPolling();
  }

  private closeSource(): void {
    clearTimeout(this.watchdog);
    this.source?.close();
    this.source = null;
  }

  /** The current stream has delivered for long enough to forget earlier failures. */
  private streamWasHealthy(): boolean {
    if (!this.source || this.deliveringSince === null) return false;
    return Date.now() - this.deliveringSince >= this.options.timing.healthyStreamMs;
  }

  private endGrace(): void {
    clearTimeout(this.graceTimer);
    this.graceTimer = undefined;
  }

  private spread(delayMs: number): number {
    return delayMs * (1 + this.options.timing.jitterRatio * (2 * this.options.random() - 1));
  }

  private openStream(): void {
    clearTimeout(this.streamTimer);
    this.streamRetryAt = null;
    const firstTry = this.lastVersion === null && this.failures === 0;
    if (!this.polling && !this.graceTimer) this.options.onState(firstTry ? "connecting" : "reconnecting");
    const created = this.options.createSource(this.options.url);
    this.source = created;
    this.deliveringSince = null;
    // A stream that was replaced may still fire: only the current one counts.
    const whenCurrent = (action: () => void) => () => {
      if (this.source === created) action();
    };
    created.onVersion((data) => whenCurrent(() => this.onStreamVersion(data))());
    // While polling, an open stream proves nothing until it delivers a version.
    created.onOpen(whenCurrent(() => (this.polling ? undefined : this.sayLive())));
    created.onError(whenCurrent(() => this.endStream("ended")));
    this.watchdog = setTimeout(() => this.endStream("silent"), this.options.timing.firstVersionTimeoutMs);
  }

  private sayLive(): void {
    this.endGrace();
    this.options.onState("live");
  }

  private onStreamVersion(data: string): void {
    if (!this.takeVersion(data)) return log.warn("ignored an unexpected message from the live stream");
    if (this.deliveringSince !== null) return;
    this.deliveringSince = Date.now();
    clearTimeout(this.watchdog);
    this.watchdog = setTimeout(() => this.endStream("dead"), this.options.timing.streamDeadlineMs);
    if (!this.polling) return;
    this.stopPolling();
    this.sayLive();
  }

  /**
   * The stream is over. "ended": the server's time limit, a cut connection or an error
   * answer. "silent": it never delivered, so something holds it back: poll at once. "dead":
   * it outlived the server's limit. EventSource would reconnect by itself, but without
   * backoff and without ever giving up.
   */
  private endStream(reason: "ended" | "silent" | "dead"): void {
    const { maxFailedStreams, reconnectBaseMs } = this.options.timing;
    const healthy = this.streamWasHealthy();
    this.closeSource();
    if (healthy) this.failures = 0;
    else this.failures = reason === "silent" ? maxFailedStreams : Math.min(this.failures + 1, maxFailedStreams);
    if (this.polling) return this.planStreamRetry();
    if (this.failures >= maxFailedStreams) return this.startPolling();
    if (healthy && reason === "ended") this.startGrace();
    else this.sayReconnecting();
    const delay = reconnectBaseMs * 2 ** Math.max(0, this.failures - 1);
    this.streamTimer = setTimeout(() => this.openStream(), this.spread(delay));
  }

  private startGrace(): void {
    this.endGrace();
    this.graceTimer = setTimeout(() => this.sayReconnecting(), this.options.timing.rolloverGraceMs);
  }

  private sayReconnecting(): void {
    this.endGrace();
    this.options.onState("reconnecting");
  }

  /** Plans the next try while polling, or keeps the time planned before the tab was hidden. */
  private planStreamRetry(): void {
    this.streamRetryAt ??= Date.now() + this.spread(this.options.timing.streamRetryMs);
    this.streamTimer = setTimeout(() => this.openStream(), Math.max(0, this.streamRetryAt - Date.now()));
  }

  private startPolling(): void {
    const controller = new AbortController();
    this.polling = controller;
    this.sayReconnecting();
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
    let failure: string | null = null;
    try {
      const version = await this.options.poll(this.options.pollUrl, signal);
      if (signal.aborted) return;
      if (!this.takeVersion(version)) failure = "UnexpectedAnswer";
    } catch (error) {
      if (signal.aborted) return;
      failure = error instanceof Error ? error.name : "unknown";
    }
    this.reportPoll(failure);
    const delay = this.spread(this.options.timing.pollIntervalMs);
    this.pollTimer = setTimeout(() => void this.pollOnce(signal), delay);
  }

  /** Shows the result in the status line; the console gets one line per outage, not per poll. */
  private reportPoll(failure: string | null): void {
    this.options.onState(failure === null ? "polling" : "reconnecting");
    if (failure !== null && !this.pollFailureReported) {
      log.warn("could not check for updates, trying again", { failure });
    }
    this.pollFailureReported = failure !== null;
  }

  /** Remembers a version and reports a change. False when `data` is not a version. */
  private takeVersion(data: string): boolean {
    const accepted = acceptVersion(this.lastVersion, data);
    if (!accepted) return false;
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

/** An error whose name says the status, because only names are reported. */
function httpStatusError(status: number): Error {
  return Object.assign(new Error("Live version request failed."), { name: `HttpStatus${status}` });
}

/**
 * One poll with `fetch`. Rejects on an error status, a timeout, an unexpected body or when
 * `signal` aborts. One controller joins the signal and the timeout: `AbortSignal.any` is
 * missing in the oldest browsers Next.js supports.
 */
export async function browserLivePoll(url: string, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const controller = new AbortController();
  const onAbort = () => controller.abort(signal.reason);
  signal.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(
    () => controller.abort(new DOMException("No answer in time.", "TimeoutError")),
    LIVE_POLL_TIMEOUT_MS,
  );
  try {
    const response = await fetch(url, { cache: "no-store", signal: controller.signal });
    if (!response.ok) throw httpStatusError(response.status);
    return pollAnswerSchema.parse(await response.json()).version;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
  }
}
