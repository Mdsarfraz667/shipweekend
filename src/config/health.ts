/** Health endpoint limits (docs/DECISIONS.md D-031). */

/** How long a probe waits for the database before answering 503. Shorter than usual probe timeouts (5 s). */
export const HEALTH_CHECK_TIMEOUT_MS = 2_000;

/** While the check keeps failing, at most one log line per this interval (plus one for each change). */
export const HEALTH_LOG_INTERVAL_MS = 60_000;
