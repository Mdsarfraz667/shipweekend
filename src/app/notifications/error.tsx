"use client";

import { Button, ButtonLink, ErrorState } from "@/components/ui";

/** Error boundary for /notifications. */
export default function NotificationsError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error && "digest" in error ? String(error.digest) : null;
  return (
    <ErrorState
      headingLevel={1}
      title="Your notifications could not be loaded"
      description={
        <>
          Something went wrong on our side. Please try again.
          {digest ? <span className="mt-1 block text-sm text-ink-muted">Reference: {digest}</span> : null}
        </>
      }
      action={
        <div className="flex flex-wrap gap-3">
          <Button onClick={() => retry()}>Try again</Button>
          <ButtonLink href="/" variant="secondary">
            Home
          </ButtonLink>
        </div>
      }
    />
  );
}
