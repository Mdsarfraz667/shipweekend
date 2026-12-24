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

const POSTGRES_PROTOCOLS: readonly string[] = ["postgres:", "postgresql:"];
/** Query parameters that send the `pg` driver, or another client, somewhere the URL itself does not show. */
const TARGET_PARAMETERS: readonly string[] = ["host", "hostaddr", "port", "db", "dbname", "database", "service"];
const LOOPBACK_HOSTS: readonly string[] = ["localhost", "127.0.0.1", "[::1]"];

/** The URL, only when its host and path really are what the driver connects to. */
function plainPostgresUrl(value: string | undefined): URL | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (!POSTGRES_PROTOCOLS.includes(url.protocol)) return null;
    return [...url.searchParams.keys()].some((key) => TARGET_PARAMETERS.includes(key.toLowerCase())) ? null : url;
  } catch {
    return null;
  }
}

/** The database name in a connection URL ("" when the path is empty); null when it cannot be trusted. */
export function databaseNameFromUrl(value: string | undefined): string | null {
  const url = plainPostgresUrl(value);
  if (!url) return null;
  try {
    return decodeURIComponent(url.pathname.replace(/^\//, ""));
  } catch {
    return null;
  }
}

/** Why DATABASE_URL does not count as a development or test database; null when it does. */
export function devDatabaseProblem(value: string | undefined): string | null {
  const name = databaseNameFromUrl(value);
  if (name === null) return "DATABASE_URL is not a plain postgresql:// URL that names its own database";
  if (isDevDatabaseName(name)) return null;
  return `the DATABASE_URL database "${name}" is not a test database (its name must contain dev, development, local or test)`;
}

/** True when the database server runs on this machine. */
export function isLoopbackDatabase(value: string | undefined): boolean {
  const url = plainPostgresUrl(value);
  return url !== null && LOOPBACK_HOSTS.includes(url.hostname);
}
