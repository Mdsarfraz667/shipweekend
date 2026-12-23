import { db } from "@/server/db";
import { blockedKeys } from "@/server/rate-limit/blocked-keys";
import { ruleLog } from "@/server/rate-limit/rule-log";
import { TRUNCATE_SQL } from "./database";

/** Empties all app tables, and what this process remembers about rate limits. Call in beforeEach of every database test. */
export async function resetDb(): Promise<void> {
  await db.$executeRawUnsafe(TRUNCATE_SQL);
  blockedKeys.clear();
  ruleLog.clear();
}
