/** Join requests and the team-size limit (docs/PLAN.md §4, §6). */
export const JOIN_LIMITS = {
  /** Maximum members per team, owner included. The DB CHECK (memberCount BETWEEN 1 AND 4) backstops it. */
  maxTeamSize: 4,
  /** Optional message sent with a join request. */
  messageMaxLength: 300,
} as const;

/**
 * Transaction settings for every transaction that locks a Team row (team-lock.ts).
 * - lockTimeoutMs: how long one call waits for the team row lock before giving up
 *   (Postgres `lock_timeout`, SQLSTATE 55P03 → typed CONFLICT "try again").
 * - maxWaitMs: how long Prisma waits for a free pool connection to start the transaction.
 * - timeoutMs: hard cap on the whole interactive transaction (Prisma rolls back after it).
 */
export const JOIN_TX = {
  lockTimeoutMs: 5_000,
  maxWaitMs: 10_000,
  timeoutMs: 15_000,
} as const;
