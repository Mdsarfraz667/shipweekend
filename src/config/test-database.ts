/**
 * The one rule for "this is a development or test database". Used by the seed
 * (prisma/seed/guard.ts) and by the e2e build guard (src/config/e2e-build.ts).
 *
 * The name must contain `dev`, `development`, `local` or `test` as a whole word between
 * `_`/`-` separators or the ends: `shipweekend_dev`, `shipweekend_test_profile`,
 * `local-shipweekend` pass; `shipweekend`, `prod`, `devops_db` do not.
 */
const DEV_DATABASE_NAME = /(^|[_-])(dev|development|local|test)([_-]|$)/i;

export function isDevDatabaseName(name: string): boolean {
  return DEV_DATABASE_NAME.test(name);
}

/** The database name in a connection URL ("" when the path is empty); null when missing or not a URL. */
export function databaseNameFromUrl(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
  } catch {
    return null;
  }
}
