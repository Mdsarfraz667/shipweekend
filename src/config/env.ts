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
