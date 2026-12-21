import { db } from "@/server/db";
import { TRUNCATE_SQL } from "./database";

/** Empties all app tables. Call in beforeEach of every database test. */
export async function resetDb(): Promise<void> {
  await db.$executeRawUnsafe(TRUNCATE_SQL);
}
