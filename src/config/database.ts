import { JOIN_TX } from "./join";

/**
 * Limits on every connection of the app's pool (src/server/db.ts, docs/DECISIONS.md D-031).
 * Without them pg waits for ever: for a free connection, for a lock, for a dead network.
 * Migrations and the seed build their own client and are not affected.
 *
 * Each value ends later than the one it backs up, so the most precise error wins:
 * lock (5 s) < statement (12 s) < client-side query (14 s) < transaction (15 s) < idle in transaction (20 s).
 */
export const DB_TIMEOUTS = {
  /** Server: longest wait for one lock (SQLSTATE 55P03). `lockTeam` sets the same value per transaction. */
  lock_timeout: JOIN_TX.lockTimeoutMs,
  /**
   * Server: longest single statement, lock waits included (57014). Must exceed TWO lock waits:
   * a queued `FOR UPDATE` first waits for its turn, then for the holder, up to lock_timeout each.
   */
  statement_timeout: 2 * JOIN_TX.lockTimeoutMs + 2_000,
  /** Client: gives up on a server or network that no longer answers, and drops the connection. */
  query_timeout: 14_000,
  /** Server: ends a transaction whose client went quiet. Prisma itself rolls back after JOIN_TX.timeoutMs. */
  idle_in_transaction_session_timeout: JOIN_TX.timeoutMs + 5_000,
  /**
   * Client: longest wait for a free or new connection. Just above JOIN_TX.maxWaitMs, so a
   * transaction gets Prisma's own P2028 first.
   */
  connectionTimeoutMillis: JOIN_TX.maxWaitMs + 2_000,
} as const;
