import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * One distinctive text per piece of test-only code. Next.js drops each piece from a normal
 * build because it stands behind a literal comparison with APP_BUILD_KIND (D-032).
 */
export const TEST_ONLY_CODE = {
  "test sign-in form": "Sign in for testing",
  "Credentials provider": '"test-login"',
  "mock GitHub client": "Simulated GitHub outage",
  "test build banner": "e2e-build-banner",
} as const;

/** Every compiled JavaScript file, server and browser (source maps quote the original code). */
function compiledFiles(distDir: string): string[] {
  return ["server", "static"].flatMap((part) =>
    readdirSync(join(distDir, part), { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".js"))
      .map((file) => join(distDir, part, file)),
  );
}

/** Names of the test-only pieces present in a build's compiled output. */
export function testOnlyCodeIn(distDir: string): ReadonlySet<string> {
  const sources = compiledFiles(distDir).map((file) => readFileSync(file, "utf8"));
  if (sources.length === 0) throw new Error(`no compiled files in ${distDir}`);
  const present = Object.entries(TEST_ONLY_CODE).filter(([, text]) => sources.some((source) => source.includes(text)));
  return new Set(present.map(([name]) => name));
}
