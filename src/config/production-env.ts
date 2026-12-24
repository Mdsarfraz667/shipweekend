/**
 * Settings a normal production build cannot work without (docs/DECISIONS.md D-035). Checked
 * once at start-up by src/instrumentation.ts, for the compiled build kind "production" only.
 * Pure, and the messages name variables and rules, never values.
 */

type EnvLike = Readonly<Record<string, string | undefined>>;

type Requirement = Readonly<{ name: string; rule: string; accepts: (value: string) => boolean }>;

/** Auth.js accepts any length. `openssl rand -base64 32`, which the docs tell people to run, gives 44. */
const AUTH_SECRET_MIN_LENGTH = 32;
/** The value in .env.example is long enough but public: with it anybody could forge a session. */
const PLACEHOLDER_PREFIX = "replace-with-";

/** Hosts where plain http is accepted, for trying a production build on one's own machine. */
const LOCAL_HOSTS: readonly string[] = ["localhost", "127.0.0.1", "[::1]"];
const POSTGRES_PROTOCOLS: readonly string[] = ["postgres:", "postgresql:"];

function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isPublicOrigin(value: string): boolean {
  const url = parseUrl(value);
  if (!url || url.pathname !== "/") return false;
  return url.protocol === "https:" || (url.protocol === "http:" && LOCAL_HOSTS.includes(url.hostname));
}

/** Like the pg driver, accepts a URL with a user but no host ("user@/db?host=/socket/dir"). */
function isPostgresUrl(value: string): boolean {
  const url = parseUrl(value) ?? parseUrl(value.replace("@/", "@socket/"));
  return url !== null && POSTGRES_PROTOCOLS.includes(url.protocol) && url.hostname + url.pathname !== "";
}

const REQUIREMENTS: readonly Requirement[] = [
  { name: "DATABASE_URL", rule: "must be a postgresql:// URL", accepts: isPostgresUrl },
  {
    name: "AUTH_SECRET",
    rule: `must be a random value of at least ${AUTH_SECRET_MIN_LENGTH} characters (openssl rand -base64 32)`,
    accepts: (value) => value.length >= AUTH_SECRET_MIN_LENGTH && !value.startsWith(PLACEHOLDER_PREFIX),
  },
  { name: "AUTH_URL", rule: "must be the public https:// address without a path (http:// only for localhost)", accepts: isPublicOrigin },
  { name: "AUTH_GITHUB_ID", rule: "must be the client ID of the GitHub OAuth app", accepts: () => true },
  { name: "AUTH_GITHUB_SECRET", rule: "must be the client secret of the GitHub OAuth app", accepts: () => true },
];

/** One line per variable that is missing, blank or unusable; empty when the app can start. */
export function productionEnvProblems(env: EnvLike): string[] {
  return REQUIREMENTS.flatMap(({ name, rule, accepts }) => {
    const value = env[name]?.trim();
    if (!value) return [`${name} is not set: it ${rule}`];
    return accepts(value) ? [] : [`${name} is not usable: it ${rule}`];
  });
}

/** Throws one error that lists every problem. */
export function assertProductionEnv(env: EnvLike): void {
  const problems = productionEnvProblems(env);
  if (problems.length > 0) throw new Error(`Refusing to start: ${problems.join("; ")}.`);
}
