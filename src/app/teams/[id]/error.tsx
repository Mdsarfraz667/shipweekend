"use client";

import { Button, ErrorState } from "@/components/ui";

export default function TeamError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error && "digest" in error ? String(error.digest) : null;
  return (
    <ErrorState
      headingLevel={1}
      title="The team page could not be loaded"
      description={
        <>
          Something went wrong on our side. Please try again.
          {digest ? <span className="mt-1 block text-sm text-ink-muted">Reference: {digest}</span> : null}
        </>
      }
      action={<Button onClick={() => retry()}>Try again</Button>}
    />
  );
}
