"use client";

import { E2eBuildBanner } from "@/components/layout/e2e-build-banner";
import "./globals.css";

/**
 * Last-resort boundary for errors in the root layout itself (for example the header
 * failing to read the session). It replaces the root layout, so it renders its own
 * document with `lang`, a title, a main landmark and an h1.
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error && "digest" in error ? String(error.digest) : null;
  return (
    <html lang="en">
      <body>
        <E2eBuildBanner />
        <title>Something went wrong · ShipWeekend</title>
        <main id="main" className="mx-auto w-full max-w-2xl px-4 py-12">
          <div role="alert" className="rounded-lg border border-danger bg-danger-soft px-6 py-8">
            <h1 className="text-lg font-bold text-danger">Something went wrong</h1>
            <p className="mt-2 text-ink">
              ShipWeekend could not be loaded. Please try again.
              {digest ? <span className="mt-1 block text-sm text-ink-muted">Reference: {digest}</span> : null}
            </p>
            <button
              type="button"
              onClick={() => retry()}
              className="mt-4 inline-flex min-h-11 items-center rounded-md border border-accent bg-accent px-4 font-semibold text-on-accent hover:bg-accent-hover"
            >
              Try again
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
