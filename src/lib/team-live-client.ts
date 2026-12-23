import { z } from "zod";
import { LIVE_VERSION_EVENT } from "@/config/live";
import { createLogger } from "@/lib/logger";

/**
 * Browser side of the live team stream (F-17), without React so it can be unit tested
 * with a fake EventSource and a fake page visibility.
 */

export type LiveState = "connecting" | "live" | "reconnecting" | "paused";

/** The part of EventSource this module uses (see `browserLiveSource`). */
export type LiveSource = {
  onOpen(callback: () => void): void;
  onError(callback: () => void): void;
  onVersion(callback: (data: string) => void): void;
  /** True once the browser has given up on this stream (EventSource.CLOSED). */
  isClosed(): boolean;
  close(): void;
};

export type PageVisibility = {
  isHidden(): boolean;
  /** Calls `callback` on every visibility change; returns the unsubscribe function. */
  subscribe(callback: () => void): () => void;
};

export type ConnectOptions = {
  url: string;
  createSource: (url: string) => LiveSource;
  visibility: PageVisibility;
  onState: (state: LiveState) => void;
  /** Called when a version different from the last one arrives (never for the first). */
  onChange: () => void;
  /** After the browser gives up on a stream (an error answer), open a new one after this long. */
  closedRetryMs: number;
};

/** The server sends 32 lowercase hex characters; anything else is ignored. */
const log = createLogger("live");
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

export function connectTeamLive(options: ConnectOptions): { stop: () => void } {
  let source: LiveSource | null = null;
  let lastVersion: string | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  function onVersion(data: string): void {
    const accepted = acceptVersion(lastVersion, data);
    if (!accepted) return log.warn("ignored an unexpected message from the live stream");
    lastVersion = accepted.version;
    if (accepted.changed) options.onChange();
  }

  function onError(failed: LiveSource): void {
    options.onState("reconnecting");
    if (!failed.isClosed() || source !== failed) return;
    // The browser will not retry an error answer by itself: try again later.
    source = null;
    retryTimer = setTimeout(open, options.closedRetryMs);
  }

  function open(): void {
    if (source || options.visibility.isHidden()) return;
    clearTimeout(retryTimer);
    options.onState(lastVersion === null ? "connecting" : "reconnecting");
    const created = options.createSource(options.url);
    created.onVersion(onVersion);
    created.onOpen(() => options.onState("live"));
    created.onError(() => onError(created));
    source = created;
  }

  function close(): void {
    clearTimeout(retryTimer);
    source?.close();
    source = null;
  }

  function onVisibility(): void {
    if (!options.visibility.isHidden()) return open();
    close();
    options.onState("paused");
  }

  const unsubscribe = options.visibility.subscribe(onVisibility);
  onVisibility();

  return { stop: () => [unsubscribe, close].forEach((step) => step()) };
}

/** Wraps the browser's EventSource. */
export function browserLiveSource(url: string): LiveSource {
  const source = new EventSource(url);
  return {
    onOpen: (callback) => source.addEventListener("open", () => callback()),
    onError: (callback) => source.addEventListener("error", () => callback()),
    onVersion: (callback) => source.addEventListener(LIVE_VERSION_EVENT, (event: MessageEvent<string>) => callback(event.data)),
    isClosed: () => source.readyState === EventSource.CLOSED,
    close: () => source.close(),
  };
}
