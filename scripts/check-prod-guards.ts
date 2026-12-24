/**
 * Proof that a normal production build cannot have the test sign-in or mock GitHub
 * (docs/DECISIONS.md D-032). `pnpm check:prod-guards`:
 *
 * 1. runs `pnpm build` with every related variable set to its most permissive value;
 * 2. checks that the test-only code is not in the compiled files, serves the build with the
 *    same variables, once per NODE_ENV value, and attacks it;
 * 3. checks that an e2e build is refused with a real-looking database or URL;
 * 4. control: the same probes find everything on the e2e build (needs .next-e2e; required on
 *    CI), and that server does not answer on the LAN address.
 *
 * Uses this checkout's Playwright database and port, so do not run it during a Playwright run.
 */
import "dotenv/config";
import { existsSync } from "node:fs";
import { Client } from "pg";
import { DEFAULT_DIST_DIR, E2E_DIST_DIR } from "../src/config/e2e-build";
import { ensureDatabase, migrateDatabase } from "../tests/setup/database";
import { e2eDatabaseUrl, e2ePort, requireTestDatabaseUrl } from "../tests/setup/isolation";
import { answersOn, lanAddress } from "./prod-guards/lan";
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
  // A normal build does not start without these (D-035). Placeholders: nothing calls GitHub with them.
  AUTH_GITHUB_ID: "guard-check-placeholder-client-id",
  AUTH_GITHUB_SECRET: "guard-check-placeholder-client-secret",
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
    ["remote database server", { DATABASE_URL: "postgresql://u:p@db.example.com:5432/shipweekend_dev" }],
    ["public AUTH_URL", { AUTH_URL: "https://shipweekend.example.com" }],
  ] as const;
  for (const [name, override] of cases) {
    for (const command of ["build", "start"] as const) {
      const args = ["exec", "next", command, ...(command === "start" ? ["-p", port] : [])];
      const { code, output } = run("pnpm", args, { ...PERMISSIVE_ENV, ...override });
      const reason = output.split("\n").find((line) => line.includes("Refusing an e2e build"))?.trim();
      report(`E2E_BUILD=true next ${command} with a ${name} is refused`, code !== 0 && reason !== undefined, reason);
    }
  }
}

/** Three NODE_ENV values: `next start` accepts any, and the answer must not depend on it. */
async function checkNormalBuild(db: Client): Promise<void> {
  reportOutput("normal build", DEFAULT_DIST_DIR, false);
  const address = lanAddress();
  for (const nodeEnv of ["production", "development", "test"]) {
    const name = `normal build, NODE_ENV=${nodeEnv}`;
    await withServer(["start", "-p", port], { ...PERMISSIVE_ENV, NODE_ENV: nodeEnv }, baseUrl, async () => {
      reportFindings(name, await probe({ baseUrl, distDir: DEFAULT_DIST_DIR, secret, db }), false);
      // Shows that the same request would notice an e2e server that other machines can reach.
      if (address && nodeEnv === "production") report("control: a normal server answers on the LAN address", await answersOn(address, port));
    });
  }
}

/** The same probes must succeed on the e2e build: otherwise a broken probe would look like a pass. */
async function checkE2eBuild(db: Client): Promise<void> {
  if (!existsSync(`${E2E_DIST_DIR}/BUILD_ID`)) {
    const message = `control skipped: no ${E2E_DIST_DIR}, so nothing shows that the probes work (run pnpm build:e2e first)`;
    // On CI a skipped control would go unnoticed, so it is a failure there.
    if (process.env.CI) report(message, false);
    else console.info(`SKIP  ${message}`);
    return;
  }
  reportOutput("control, e2e build", E2E_DIST_DIR, true);
  const address = lanAddress();
  await withServer(["start:e2e", "-p", port], PERMISSIVE_ENV, baseUrl, async () => {
    reportFindings("control, e2e build", await probe({ baseUrl, distDir: E2E_DIST_DIR, secret, db }), true);
    if (address) report("e2e server does not answer on the LAN address", !(await answersOn(address, port)));
    else console.info("SKIP  this machine has no LAN address to try the e2e server on");
  });
}

async function main(): Promise<void> {
  await ensureDatabase(databaseUrl);
  migrateDatabase(databaseUrl);
  const build = run("pnpm", ["build"], PERMISSIVE_ENV);
  if (build.code !== 0) throw new Error(`pnpm build failed:\n${build.output}`);

  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    await checkNormalBuild(db);
    checkRefusals();
    await checkE2eBuild(db);
  } finally {
    await db.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
