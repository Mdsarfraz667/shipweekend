import type { NextConfig } from "next";
import { assertE2eEnv, buildKindFor, DEFAULT_DIST_DIR, E2E_DIST_DIR } from "./src/config/e2e-build";

// cacheComponents is off on purpose: almost every page reads the session and the
// database per request. See docs/DECISIONS.md (D-002).
const baseConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
  images: {
    remotePatterns: [{ protocol: "https", hostname: "avatars.githubusercontent.com" }],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

/**
 * `env` values replace `process.env.APP_BUILD_KIND` in the compiled code, so the kind of
 * build is fixed when it is built. An e2e build (`pnpm build:e2e`, has the test sign-in)
 * gets its own directory and is refused unless the database and URL are local test ones.
 * Its own tsconfig keeps its generated route types out of the normal type check, where an
 * old e2e build would report pages that have moved since. See docs/DECISIONS.md (D-032).
 */
export default function nextConfig(phase: string): NextConfig {
  const kind = buildKindFor(phase, process.env);
  if (kind === "e2e") assertE2eEnv(process.env);
  return {
    ...baseConfig,
    distDir: kind === "e2e" ? E2E_DIST_DIR : DEFAULT_DIST_DIR,
    typescript: { tsconfigPath: kind === "e2e" ? "tsconfig.e2e.json" : "tsconfig.json" },
    env: { APP_BUILD_KIND: kind },
  };
}
