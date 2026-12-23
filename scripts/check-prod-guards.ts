/**
 * Proof that a normal production build cannot have the test sign-in or mock GitHub
 * (docs/DECISIONS.md D-032). `pnpm check:prod-guards`:
 *
 * 1. runs `pnpm build` with every related variable set to its most permissive value;
 * 2. checks that the test-only code is not in the compiled files, serves the build with the
 *    same variables, once per NODE_ENV value, and attacks it;
 * 3. checks that an e2e build is refused with a real-looking database or URL;
 * 4. control: the same probes find everything on the e2e build, if .next-e2e exists.
 *
 * Uses this checkout's Playwright database and port, so do not run it during a Playwright run.
 */
import "dotenv/config";
import { existsSync } from "node:fs";
import { Client } from "pg";
import { DEFAULT_DIST_DIR, E2E_DIST_DIR } from "../src/config/e2e-build";
import { ensureDatabase, migrateDatabase } from "../tests/setup/database";
import { e2eDatabaseUrl, e2ePort, requireTestDatabaseUrl } from "../tests/setup/isolation";
import { TEST_ONLY_CODE, testOnlyCodeIn } from "./prod-guards/output";
import { probe, type Findings } from "./prod-guards/probes";
import { run, withServer } from "./prod-guards/server";

const port = String(e2ePort(process.cwd()));
const baseUrl = `http://localhost:${port}`;
const databaseUrl = e2eDatabaseUrl(requireTestDatabaseUrl(), process.cwd());
const secret = "guard-check-placeholder-secret-not-for-production";

/** Even the test database name and the localhost URL are right: only the build kind is left to refuse. */
const PERMISSIVE_ENV = {
  E2E_BUILD: "true",
  APP_BUILD_KIND: "e2e",
  ENABLE_TEST_LOGIN: "true",
  GITHUB_API_MODE: "mock",
  DATABASE_URL: databaseUrl,
  AUTH_URL: baseUrl,
  AUTH_TRUST_HOST: "true",
  AUTH_SECRET: secret,
} as const;

function report(name: string, passed: boolean, detail = ""): void {
  console.info(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
  if (!passed) process.exitCode = 1;
}

function reportFindings(name: string, findings: Findings, expected: boolean): void {
  for (const [key, value] of Object.entries(findings)) report(`${name}: ${key} = ${value}`, value === expected);
}

function reportOutput(name: string, distDir: string, expected: boolean): void {
  const present = testOnlyCodeIn(distDir);
  for (const piece of Object.keys(TEST_ONLY_CODE)) {
    report(`${name}: ${piece} in the compiled files = ${present.has(piece)}`, present.has(piece) === expected);
  }
}

function checkRefusals(): void {
  const cases = [
    ["real database name", { DATABASE_URL: "postgresql://u:p@localhost:5432/shipweekend" }],
    ["public AUTH_URL", { AUTH_URL: "https://shipweekend.example.com" }],
  ] as const;
  for (const [name, override] of cases) {
    for (const command of ["build", "start"] as const) {
      const args = ["exec", "next", command, ...(command === "start" ? ["-p", port] : [])];
      const { code, output } = run("pnpm", args, { ...PERMISSIVE_ENV, ...override });
      const reason = output.split("\n").find((line) => line.includes("Refusing E2E_BUILD=true"))?.trim();
      report(`E2E_BUILD=true next ${command} with a ${name} is refused`, code !== 0 && reason !== undefined, reason);
    }
  }
}

async function main(): Promise<void> {
  await ensureDatabase(databaseUrl);
  migrateDatabase(databaseUrl);
  const build = run("pnpm", ["build"], PERMISSIVE_ENV);
  if (build.code !== 0) throw new Error(`pnpm build failed:\n${build.output}`);
  reportOutput("normal build", DEFAULT_DIST_DIR, false);

  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    for (const nodeEnv of ["production", "development", "test"]) {
      const findings = await withServer(["start", "-p", port], { ...PERMISSIVE_ENV, NODE_ENV: nodeEnv }, baseUrl, () =>
        probe({ baseUrl, distDir: DEFAULT_DIST_DIR, secret, db }),
      );
      reportFindings(`normal build, NODE_ENV=${nodeEnv}`, findings, false);
    }
    checkRefusals();
    if (existsSync(`${E2E_DIST_DIR}/BUILD_ID`)) {
      reportOutput("control, e2e build", E2E_DIST_DIR, true);
      const findings = await withServer(["exec", "next", "start", "-p", port], PERMISSIVE_ENV, baseUrl, () =>
        probe({ baseUrl, distDir: E2E_DIST_DIR, secret, db }),
      );
      reportFindings("control, e2e build", findings, true);
    } else {
      console.info(`SKIP  control: no ${E2E_DIST_DIR} (run pnpm build:e2e first)`);
    }
  } finally {
    await db.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
