import "dotenv/config";
import { ensureDatabase, migrateDatabase } from "./database";
import { requireTestDatabaseUrl, testDatabaseUrl } from "./isolation";

/** Vitest globalSetup: create and migrate this checkout's test database once per run. */
export default async function setup(): Promise<void> {
  const url = testDatabaseUrl(requireTestDatabaseUrl(), process.cwd());
  await ensureDatabase(url);
  migrateDatabase(url);
}
