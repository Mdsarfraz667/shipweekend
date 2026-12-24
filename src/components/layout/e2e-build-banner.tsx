/** Shown on every page of an e2e build (`pnpm build:e2e`), so it can never pass for the real site (D-032). */
export function E2eBuildBanner() {
  // A literal at build time, so other builds do not even contain the text.
  if (process.env.APP_BUILD_KIND !== "e2e") return null;
  return (
    <p data-testid="e2e-build-banner" className="bg-ink px-4 py-1 text-center text-sm font-semibold text-canvas">
      Test build with a test sign-in. Do not deploy.
    </p>
  );
}
