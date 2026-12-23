/** Health endpoint limits (docs/DECISIONS.md D-031). */

/** How long a probe waits for the database before answering 503. Shorter than usual probe timeouts (5 s). */
export const HEALTH_CHECK_TIMEOUT_MS = 2_000;

/**
 * Probes share one running query, so a hung database costs one pooled connection and not
 * one per probe. After this long the query is given up on and the next probe starts a new one.
 */
export const HEALTH_CHECK_STALE_MS = 30_000;
