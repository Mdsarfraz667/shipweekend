"use client";

import { Button, ErrorState } from "@/components/ui";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error && "digest" in error ? String(error.digest) : null;
  return (
    <ErrorState
      headingLevel={1}
      title="Something went wrong"
      description={
        <>
          The page could not be loaded. Please try again.
          {digest ? <span className="mt-1 block text-sm text-ink-muted">Reference: {digest}</span> : null}
        </>
      }
      action={<Button onClick={() => retry()}>Try again</Button>}
    />
  );
}
