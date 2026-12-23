/** Live team updates (docs/FEATURES.md F-17, docs/DECISIONS.md D-025). */

export type LiveStreamLimits = {
  /** How often one open stream asks the database for the team's version. */
  checkIntervalMs: number;
  /** How often a comment line is sent so proxies do not close an idle connection. */
  heartbeatMs: number;
  /** A stream closes itself after this long; the browser's EventSource then reconnects. */
  maxDurationMs: number;
  /** Sent to the browser as the SSE `retry:` field: wait this long before reconnecting. */
  retryMs: number;
};

const SECOND = 1000;

export const LIVE_STREAM_LIMITS: LiveStreamLimits = {
  checkIntervalMs: 3 * SECOND,
  heartbeatMs: 25 * SECOND,
  maxDurationMs: 5 * 60 * SECOND,
  retryMs: 3 * SECOND,
};

/** SSE event name that carries the opaque version string (and nothing else). */
export const LIVE_VERSION_EVENT = "version";

/** How long the "Updated just now" line stays before it is cleared. */
export const LIVE_UPDATED_NOTICE_MS = 30 * SECOND;

/** Path of a team's live stream. */
export function teamLivePath(teamId: string): string {
  return `/api/teams/${encodeURIComponent(teamId)}/live`;
}
