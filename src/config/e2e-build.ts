import { devDatabaseProblem, isLoopbackDatabase } from "./test-database";

/**
 * Which kind of build this code was compiled into (docs/DECISIONS.md D-032).
 *
 * next.config.ts decides it from the Next.js phase and compiles it in as
 * `process.env.APP_BUILD_KIND`, so no runtime environment variable can change it.
 * Also imported by next.config.ts: relative imports only, no `server-only`.
 */

type EnvLike = Readonly<Record<string, string | undefined>>;

export type BuildKind = "development" | "e2e" | "production";

export const DEFAULT_DIST_DIR = ".next";
/** The e2e build never shares a directory with the real one, so it cannot be deployed by mistake. */
export const E2E_DIST_DIR = ".next-e2e";

const LOCAL_HOSTS: readonly string[] = ["localhost", "127.0.0.1"];
/** Same value as PHASE_DEVELOPMENT_SERVER in next/constants. */
const DEVELOPMENT_PHASE = "phase-development-server";

/** Fails closed: anything unknown is a production build. */
export function parseBuildKind(raw: string | undefined): BuildKind {
  return raw === "development" || raw === "e2e" ? raw : "production";
}

/** Build time only: `next dev` → development; otherwise e2e needs E2E_BUILD=true. */
export function buildKindFor(phase: string, env: EnvLike): BuildKind {
  if (phase === DEVELOPMENT_PHASE) return "development";
  return env.E2E_BUILD === "true" ? "e2e" : "production";
}

function isLocalUrl(value: string | undefined): boolean {
  if (!value) return false;
  try {
    return LOCAL_HOSTS.includes(new URL(value).hostname);
  } catch {
    return false;
  }
}

/** Why an e2e build may not be built or served in this environment; null when it may. */
export function e2eEnvProblem(env: EnvLike): string | null {
  const databaseProblem = devDatabaseProblem(env.DATABASE_URL);
  if (databaseProblem) return databaseProblem;
  if (!isLoopbackDatabase(env.DATABASE_URL)) return "the DATABASE_URL host is not localhost, 127.0.0.1 or ::1";
  if (!isLocalUrl(env.AUTH_URL)) return "the AUTH_URL host is not localhost or 127.0.0.1";
  return null;
}

/**
 * Stops `next build` / `next start` of an e2e build anywhere but on a local test setup.
 * Called by next.config.ts and again by src/instrumentation.ts from the compiled kind.
 */
export function assertE2eEnv(env: EnvLike): void {
  const problem = e2eEnvProblem(env);
  if (problem) throw new Error(`Refusing an e2e build (E2E_BUILD=true): ${problem}. This build has a test sign-in; never deploy it.`);
}

/**
 * The compiled-in value. Must stay a literal `process.env.APP_BUILD_KIND` access:
 * Next.js replaces exactly that expression at build time, not dynamic lookups.
 */
export const BUILD_KIND: BuildKind = parseBuildKind(process.env.APP_BUILD_KIND);
