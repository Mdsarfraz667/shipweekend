import { ensureDatabase, migrateDatabase, truncateAll } from "../setup/database";

/** Playwright globalSetup: create, migrate and empty this checkout's e2e database. */
export default async function globalSetup(): Promise<void> {
  const url = process.env.E2E_DATABASE_URL;
  if (!url) throw new Error("E2E_DATABASE_URL was not set by playwright.config.ts");
  await ensureDatabase(url);
  migrateDatabase(url);
  await truncateAll(url);
}
