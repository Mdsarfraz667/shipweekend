"use client";

import { Button, ButtonLink, ErrorState } from "@/components/ui";

export default function IdeasError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error && "digest" in error ? String(error.digest) : null;
  return (
    <ErrorState
      headingLevel={1}
      title="We could not load ideas"
      description={
        <>
          Something went wrong on our side. Please try again in a moment.
          {digest ? <span className="mt-1 block text-sm text-ink-muted">Reference: {digest}</span> : null}
        </>
      }
      action={
        <div className="flex flex-wrap gap-3">
          <Button onClick={() => retry()}>Try again</Button>
          <ButtonLink href="/ideas" variant="secondary">
            Back to all ideas
          </ButtonLink>
        </div>
      }
    />
  );
}
