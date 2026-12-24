import "dotenv/config";
import { defineConfig, devices } from "@playwright/test";
import { isProdTarget } from "./tests/e2e/target";
import { E2E_WEBHOOK_SECRET } from "./tests/e2e/webhook-secret";
import { e2eDatabaseUrl, e2ePort, requireTestDatabaseUrl } from "./tests/setup/isolation";

// Chromium is installed inside node_modules (PLAYWRIGHT_BROWSERS_PATH=0).
process.env.PLAYWRIGHT_BROWSERS_PATH ??= "0";

const port = e2ePort(process.cwd());
const baseURL = `http://localhost:${port}`;
const databaseUrl = e2eDatabaseUrl(requireTestDatabaseUrl(), process.cwd());

// Read by tests/e2e/global-setup.ts (runs in this process).
process.env.E2E_DATABASE_URL = databaseUrl;

/**
 * E2E_TARGET=prod serves the e2e production build (`pnpm build:e2e`, output in .next-e2e)
 * with `next start`; anything else keeps the default, `next dev`. A normal production
 * build has no test sign-in and cannot be used here (D-006, D-032). Both listen on
 * localhost only: other machines must not reach the test sign-in.
 */
const serverCommand = isProdTarget ? "start:e2e" : "exec next dev -H localhost";

export default defineConfig({
  testDir: "./tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "warmup", testMatch: /warmup\.setup\.ts/ },
    {
      name: "desktop",
      dependencies: ["warmup"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
    {
      name: "phone",
      dependencies: ["warmup"],
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: {
    command: `pnpm ${serverCommand} -p ${port}`,
    url: baseURL,
    timeout: 180_000,
    reuseExistingServer: false,
    stdout: "ignore",
    stderr: "pipe",
    env: {
      E2E_BUILD: isProdTarget ? "true" : "",
      DATABASE_URL: databaseUrl,
      ENABLE_TEST_LOGIN: "true",
      GITHUB_API_MODE: "mock",
      AUTH_URL: baseURL,
      AUTH_TRUST_HOST: "true",
      AUTH_SECRET: process.env.AUTH_SECRET ?? "e2e-only-placeholder-secret-not-for-production",
      // Fake constant (F-16): tests/e2e/webhooks.spec.ts derives each team's secret from it (D-034).
      GITHUB_WEBHOOK_SECRET: E2E_WEBHOOK_SECRET,
    },
  },
});
