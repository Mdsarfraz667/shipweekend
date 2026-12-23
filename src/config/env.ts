/**
 * Environment flags that change behaviour. Kept free of server-only imports so
 * they can be unit-tested and read from config files.
 */

type EnvLike = Readonly<Record<string, string | undefined>>;

/**
 * Test sign-in (username only, no GitHub) is available only when explicitly
 * enabled AND the app is not a production build. See docs/DECISIONS.md D-006.
 */
export function isTestLoginEnabled(env: EnvLike = process.env): boolean {
  return env.ENABLE_TEST_LOGIN === "true" && env.NODE_ENV !== "production";
}

/** "mock" GitHub API is honoured only outside production. */
export function githubApiMode(env: EnvLike = process.env): "live" | "mock" {
  if (env.NODE_ENV === "production") return "live";
  return env.GITHUB_API_MODE === "mock" ? "mock" : "live";
}

/** Shorter values are treated as "not configured" (a guessable secret is no secret). */
export const GITHUB_WEBHOOK_SECRET_MIN_LENGTH = 16;

/**
 * Key material for the webhook secret of every team (D-034, src/lib/webhook-secret.ts). It is
 * never given to anyone and never accepted as a signature key itself. Null when unset or shorter than GITHUB_WEBHOOK_SECRET_MIN_LENGTH: the route then
 * answers 503 and stores nothing. Never log or render the value.
 */
export function githubWebhookSecret(env: EnvLike = process.env): string | null {
  const value = env.GITHUB_WEBHOOK_SECRET;
  if (!value || value.length < GITHUB_WEBHOOK_SECRET_MIN_LENGTH) return null;
  return value;
}

const PROXY_HOPS_DEFAULT = 1;
const PROXY_HOPS_MAX = 10;

/**
 * How many proxies in front of the app add the address they saw to X-Forwarded-For
 * (D-030). Too high lets a client choose its own address; too low makes everybody share
 * the inner proxy's. Unset or empty means 1. Any other invalid value throws, also at
 * start-up (src/instrumentation.ts): a silent default would lock visitors out.
 */
export function trustedProxyHops(env: EnvLike = process.env): number {
  const value = env.TRUSTED_PROXY_HOPS?.trim();
  if (!value) return PROXY_HOPS_DEFAULT;
  const hops = Number(value);
  if (Number.isInteger(hops) && hops >= 1 && hops <= PROXY_HOPS_MAX) return hops;
  throw new Error(`TRUSTED_PROXY_HOPS must be a whole number from 1 to ${PROXY_HOPS_MAX}, or unset (= ${PROXY_HOPS_DEFAULT}).`);
}

/** Auth.js's own secret, also the source of the unsubscribe-link key (D-033). Never log or render it. */
export function authSecret(env: EnvLike = process.env): string | null {
  return env.AUTH_SECRET || null;
}

/**
 * The app's public origin (scheme + host + port) from AUTH_URL, the same value Auth.js
 * uses for its callbacks. Null when unset or not an http(s) URL.
 */
export function appOrigin(env: EnvLike = process.env): string | null {
  const value = env.AUTH_URL;
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}
