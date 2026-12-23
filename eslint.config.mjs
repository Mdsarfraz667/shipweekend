import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Server output goes through src/lib/logger.ts, which redacts secrets (D-031).
  { files: ["src/**/*.{ts,tsx}"], ignores: ["src/lib/logger.ts"], rules: { "no-console": "error" } },
  globalIgnores([
    ".next/**",
    ".next-e2e/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Git worktrees of this repo live here; each is linted from its own folder.
    ".worktrees/**",
    "src/generated/**",
    "test-results/**",
    "playwright-report/**",
    "blob-report/**",
    "coverage/**",
  ]),
]);

export default eslintConfig;
