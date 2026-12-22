/**
 * Safety checks for the seed. The seed deletes and recreates every `seed-` user and
 * their ideas, so it must never run against a real deployment.
 *
 * 1. NODE_ENV=production → refuse, whatever the database is called.
 * 2. The name of the database the client is actually connected to (asked from
 *    PostgreSQL with `SELECT current_database()`, not parsed from an env variable)
 *    must contain `dev`, `development`, `local` or `test` as a whole word between
 *    `_`/`-` separators or the ends: `shipweekend_dev`, `shipweekend_test_profile`,
 *    `local-shipweekend` pass; `shipweekend`, `prod`, `devops_db` do not. Test
 *    databases are allowed so the integration test can run the real seed.
 */

const DEV_DATABASE_NAME = /(^|[_-])(dev|development|local|test)([_-]|$)/i;

export function isDevDatabaseName(name: string): boolean {
  return DEV_DATABASE_NAME.test(name);
}

export type SeedEnv = Readonly<{ NODE_ENV?: string }>;

/** Throws when NODE_ENV is production. Runs before any database access. */
export function assertNotProduction(env: SeedEnv): void {
  if (env.NODE_ENV === "production") {
    throw new Error("Refusing to seed: NODE_ENV is \"production\". The seed is for development databases only.");
  }
}

/** Throws unless `name` looks like a development or test database. */
export function assertDevDatabase(name: string): void {
  if (!isDevDatabaseName(name)) {
    throw new Error(
      `Refusing to seed database "${name}": its name must contain dev, development, local or test ` +
        "(for example shipweekend_dev).",
    );
  }
}
