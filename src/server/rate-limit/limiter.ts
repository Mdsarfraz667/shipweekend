import "server-only";
import { RATE_LIMIT_CLEANUP_BATCH, type RateLimitRule } from "@/config/rate-limits";
import { secondsUntil } from "@/lib/rate-limit";
import { db } from "@/server/db";
import { describeDbError } from "@/server/db-error";
import { blockedKeys } from "./blocked-keys";
import { ruleLog } from "./rule-log";

export type RateLimitDecision = { allowed: true } | { allowed: false; retryAfterSeconds: number };

export type RateLimiter = {
  /** Counts one call for `key` and says whether it is within `rule`. Throws when the store fails. */
  limit(key: string, rule: Pick<RateLimitRule, "limit" | "windowSeconds">, now: Date): Promise<RateLimitDecision>;
};

type WindowRow = { allowed: boolean; count: number; expiresAt: Date };

/**
 * Deletes a few ended windows. SKIP LOCKED: never waits for, or deadlocks with, another
 * request. A failure only leaves old rows behind, so it must not fail the request.
 */
async function deleteEndedWindows(now: Date): Promise<void> {
  try {
    await db.$executeRaw`
      DELETE FROM "RateLimit" WHERE "key" IN (
        SELECT "key" FROM "RateLimit" WHERE "expiresAt" <= ${now.toISOString()}::timestamp
        ORDER BY "expiresAt" LIMIT ${RATE_LIMIT_CLEANUP_BATCH} FOR UPDATE SKIP LOCKED
      )`;
  } catch (error) {
    ruleLog.write("error", "could not delete old rows", "all", describeDbError(error));
  }
}

/**
 * Fixed window per key, starting at the key's first call. The decision is one statement:
 * `hit` inserts, counts up or restarts the row under PostgreSQL's row lock, and returns
 * nothing when the window is full. The second SELECT only reads when that full window ends.
 *
 * A refused call changes no value but is not free: ON CONFLICT DO UPDATE locks the row even
 * when its WHERE is false. So each process remembers refused keys (blocked-keys.ts) and asks
 * the database only once per full window.
 *
 * Times go in as UTC text cast to `timestamp`, which ignores the session time zone. (With
 * `timestamptz` columns the pg adapter shifts values when that zone is not UTC.)
 */
export const postgresRateLimiter: RateLimiter = {
  async limit(key, rule, now) {
    const secondsLeft = blockedKeys.secondsLeft(key, now);
    if (secondsLeft !== null) return { allowed: false, retryAfterSeconds: secondsLeft };

    const nowIso = now.toISOString();
    const newEndIso = new Date(now.getTime() + rule.windowSeconds * 1000).toISOString();
    const [row] = await db.$queryRaw<WindowRow[]>`
      WITH hit AS (
        INSERT INTO "RateLimit" AS current ("key", "count", "expiresAt")
        VALUES (${key}, 1, ${newEndIso}::timestamp)
        ON CONFLICT ("key") DO UPDATE SET
          "count" = CASE WHEN current."expiresAt" <= ${nowIso}::timestamp THEN 1 ELSE current."count" + 1 END,
          "expiresAt" = CASE WHEN current."expiresAt" <= ${nowIso}::timestamp THEN EXCLUDED."expiresAt" ELSE current."expiresAt" END
        WHERE current."expiresAt" <= ${nowIso}::timestamp OR current."count" < ${rule.limit}
        RETURNING "count", "expiresAt"
      )
      SELECT TRUE AS allowed, "count", "expiresAt" FROM hit
      UNION ALL
      SELECT FALSE, "count", "expiresAt" FROM "RateLimit" WHERE "key" = ${key} AND NOT EXISTS (SELECT 1 FROM hit)`;

    // No row at all: refused, by a window that others created and filled after this
    // statement started. It ends within one full window.
    if (!row) return { allowed: false, retryAfterSeconds: rule.windowSeconds };
    if (!row.allowed) {
      blockedKeys.block(key, row.expiresAt);
      return { allowed: false, retryAfterSeconds: Math.min(secondsUntil(row.expiresAt, now), rule.windowSeconds) };
    }
    // Only a new window can add a row, so cleaning up here keeps the table small.
    if (row.count === 1) await deleteEndedWindows(now);
    return { allowed: true };
  },
};
