/** Live team updates (docs/FEATURES.md F-17, docs/DECISIONS.md D-025 and D-029). */

export type LiveStreamLimits = {
  /** How often one open stream asks the database for the team's version. */
  checkIntervalMs: number;
  /** How often a comment line is sent so proxies do not close an idle connection. */
  heartbeatMs: number;
  /** A stream ends itself after this long and the page opens the next one. */
  maxDurationMs: number;
  /** Sent to the browser as the SSE `retry:` field: wait this long before reconnecting. */
  retryMs: number;
};

const SECOND = 1000;

export const LIVE_STREAM_LIMITS: LiveStreamLimits = {
  checkIntervalMs: 3 * SECOND,
  heartbeatMs: 25 * SECOND,
  // Below the 60 seconds after which many hosts and proxies cut a response.
  maxDurationMs: 50 * SECOND,
  retryMs: 3 * SECOND,
};

/**
 * How many streams one viewer may hold open at once, counted per server process (D-029).
 * Hidden tabs hold none. Above the cap the page polls instead.
 */
export const LIVE_OPEN_STREAM_CAPS = {
  /** Signed in. Under the 6 connections a browser allows per HTTP/1.1 host, so the site stays usable. */
  perUser: 4,
  /** Signed out, per network address: higher, because a school or office can share one. */
  perAddress: 20,
} as const;

/** When the page reconnects its stream, when it polls instead, and how often. */
export type LiveClientTiming = {
  /** Wait before opening the next stream; doubles after every failed one. */
  reconnectBaseMs: number;
  /** After this many failed streams in a row the page polls. */
  maxFailedStreams: number;
  /** A stream that delivered for less than this long counts as failed. */
  healthyStreamMs: number;
  /** A stream that delivers nothing for this long is held back by something: poll at once. */
  firstVersionTimeoutMs: number;
  /** A stream still open after this long is dead: the server ends every stream earlier. */
  streamDeadlineMs: number;
  /** Time between two polls. */
  pollIntervalMs: number;
  /** While polling, try a stream again this often. */
  streamRetryMs: number;
  /** After a stream that ended normally, keep saying "Live" this long while the next one opens. */
  rolloverGraceMs: number;
  /**
   * Reconnects, polls and stream retries are spread by up to this share either way, so pages
   * whose streams were all cut at once (a deploy) do not come back in step.
   */
  jitterRatio: number;
};

export const LIVE_CLIENT_TIMING: LiveClientTiming = {
  reconnectBaseMs: 1 * SECOND,
  maxFailedStreams: 3,
  healthyStreamMs: 20 * SECOND,
  firstVersionTimeoutMs: 10 * SECOND,
  streamDeadlineMs: LIVE_STREAM_LIMITS.maxDurationMs + 15 * SECOND,
  pollIntervalMs: 10 * SECOND,
  streamRetryMs: 2 * 60 * SECOND,
  rolloverGraceMs: 3 * SECOND,
  jitterRatio: 0.2,
};

/** A poll without an answer after this long has failed. */
export const LIVE_POLL_TIMEOUT_MS = 10 * SECOND;

/** SSE event name that carries the opaque version string (and nothing else). */
export const LIVE_VERSION_EVENT = "version";

/** How long the "Updated just now" line stays before it is cleared. */
export const LIVE_UPDATED_NOTICE_MS = 30 * SECOND;

/** Path of a team's live stream. */
export function teamLivePath(teamId: string): string {
  return `/api/teams/${encodeURIComponent(teamId)}/live`;
}

/** Path of the plain JSON answer with a team's current version, for pages that poll. */
export function teamLiveVersionPath(teamId: string): string {
  return `${teamLivePath(teamId)}/version`;
}
