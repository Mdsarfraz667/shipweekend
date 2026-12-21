/**
 * Per-worktree test isolation (docs/DECISIONS.md D-007).
 *
 * When the working directory is inside `.worktrees/<name>/`, tests use a database
 * and dev-server port derived from <name>, so parallel worktrees never share data.
 * In the repository root the plain TEST_DATABASE_URL and the default port are used.
 * Used by vitest.config.ts, playwright.config.ts and the global setups.
 */

export const ROOT_E2E_PORT = 3001;
const WORKTREE_PORT_BASE = 3100;
const WORKTREE_PORT_RANGE = 800;
const MAX_NAME_LENGTH = 30;

/** "<…>/.worktrees/<name>/…" → "<name>"; null outside a worktree. */
export function worktreeName(cwd: string): string | null {
  const parts = cwd.split(/[\\/]+/);
  const index = parts.lastIndexOf(".worktrees");
  if (index === -1 || index + 1 >= parts.length) return null;
  const name = parts[index + 1];
  return name ? name : null;
}

/** Lowercase, [a-z0-9_] only, collapsed underscores, max 30 chars (Postgres names are ≤ 63). */
export function sanitiseName(name: string): string {
  const clean = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, MAX_NAME_LENGTH)
    .replace(/_+$/g, "");
  return clean || "wt";
}

/** FNV-1a 32-bit: stable across runs and Node versions. */
export function stableHash(value: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function withDatabaseName(baseUrl: string, name: string): string {
  const url = new URL(baseUrl);
  url.pathname = `/${name}`;
  return url.toString();
}

export function databaseName(url: string): string {
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
}

function suffixed(baseUrl: string, cwd: string, extra?: string): string {
  const wt = worktreeName(cwd);
  const parts = [databaseName(baseUrl), extra, wt ? sanitiseName(wt) : undefined].filter(Boolean);
  return withDatabaseName(baseUrl, parts.join("_"));
}

/** Database for Vitest: TEST_DATABASE_URL, or `<base>_<name>` inside a worktree. */
export function testDatabaseUrl(baseUrl: string, cwd: string): string {
  return suffixed(baseUrl, cwd);
}

/** Database for Playwright: `<base>_e2e`, or `<base>_e2e_<name>` inside a worktree. */
export function e2eDatabaseUrl(baseUrl: string, cwd: string): string {
  return suffixed(baseUrl, cwd, "e2e");
}

/** Dev-server port for Playwright: 3001 in the root, 3100–3899 derived from the worktree name. */
export function e2ePort(cwd: string): number {
  const wt = worktreeName(cwd);
  if (!wt) return ROOT_E2E_PORT;
  return WORKTREE_PORT_BASE + (stableHash(sanitiseName(wt)) % WORKTREE_PORT_RANGE);
}

/** Reads TEST_DATABASE_URL or fails with a clear message. */
export function requireTestDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const url = env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL is not set. Copy .env.example to .env and fill it in.");
  return url;
}
