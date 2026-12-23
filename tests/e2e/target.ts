/**
 * True when Playwright tests the e2e production build (`next start` on .next-e2e) instead of
 * `next dev`. Set with E2E_TARGET=prod (`pnpm test:e2e:prod`). A test may branch on it only
 * where the two servers differ on purpose, never to hide a production bug (D-032).
 */
export const isProdTarget = process.env.E2E_TARGET === "prod";
