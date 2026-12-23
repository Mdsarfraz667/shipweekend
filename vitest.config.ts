import "dotenv/config";
import { fileURLToPath } from "node:url";
import tsconfigPaths from "vite-tsconfig-paths";
import { defineConfig } from "vitest/config";
import { requireTestDatabaseUrl, testDatabaseUrl } from "./tests/setup/isolation";

const testDbUrl = testDatabaseUrl(requireTestDatabaseUrl(), process.cwd());

export default defineConfig({
  plugins: [tsconfigPaths({ projects: ["./tsconfig.json"] })],
  resolve: {
    alias: {
      "server-only": fileURLToPath(new URL("./tests/setup/server-only-stub.ts", import.meta.url)),
    },
  },
  test: {
    include: ["src/**/*.test.ts", "src/**/*.test.tsx", "tests/**/*.test.ts"],
    exclude: [".worktrees/**", "src/generated/**", ".next/**", ".next-e2e/**", "test-results/**", "playwright-report/**", "node_modules/**", "tests/e2e/**"],
    environment: "node",
    globalSetup: ["./tests/setup/vitest-global.ts"],
    // One real PostgreSQL database per checkout: run test files one at a time.
    fileParallelism: false,
    // APP_BUILD_KIND is compiled in by next.config.ts; Vitest has no such step.
    env: { DATABASE_URL: testDbUrl, APP_BUILD_KIND: "development" },
    testTimeout: 15_000,
    hookTimeout: 60_000,
  },
});
