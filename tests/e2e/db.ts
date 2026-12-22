import "dotenv/config";
import { test as base } from "@playwright/test";
import { Pool } from "pg";
import { e2eDatabaseUrl, requireTestDatabaseUrl } from "../setup/isolation";

export { expect } from "@playwright/test";
export type { Pool } from "pg";

/**
 * `test` with a worker-scoped `db` pool on this worktree's e2e database (the one
 * `next dev` uses). Plain `pg` with parameterised SQL: the generated Prisma 7 client
 * is ESM-only (import.meta), which Playwright's CommonJS test loader cannot import.
 *
 * Why a worker fixture and not a module-level pool ended in `test.afterAll`: with
 * `fullyParallel`, every test is its own group, and one worker can run several groups
 * from the same file. Playwright runs file-level `beforeAll`/`afterAll` around each
 * group while the module stays loaded, so a module pool ended in `afterAll` is dead
 * for the next group in that worker. A worker fixture is set up once per worker and
 * torn down when the worker exits, so the pool lives exactly as long as its users.
 */
export const test = base.extend<object, { db: Pool }>({
  db: [
    // `provide` is Playwright's `use` callback, renamed so the React hooks lint rule leaves it alone.
    async ({}, provide) => {
      const pool = new Pool({ connectionString: e2eDatabaseUrl(requireTestDatabaseUrl(), process.cwd()), max: 2 });
      try {
        await provide(pool);
      } finally {
        await pool.end();
      }
    },
    { scope: "worker" },
  ],
});
