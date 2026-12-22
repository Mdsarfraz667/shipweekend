"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { clearRequestSent, wasRequestSent } from "./sent-flag";

/** Same wording as the action's success message (src/server/actions/join-requests.ts). */
export const REQUEST_SENT_MESSAGE = "Request sent. The owner will review it.";

/**
 * Wraps the "Your request" status. Right after this tab sent the request, it shows the
 * confirmation and takes focus, so screen readers read the outcome ("Request sent…
 * Pending for Backend") and keyboard users continue from here instead of from the top.
 */
export function JoinRequestOutcome({ ideaId, children }: { ideaId: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [justSent] = useState(() => wasRequestSent(ideaId));

  useEffect(() => {
    if (!justSent) return;
    clearRequestSent(ideaId);
    ref.current?.focus();
  }, [justSent, ideaId]);

  return (
    <div ref={ref} tabIndex={-1} data-testid="join-request-outcome" className="space-y-2 rounded-md">
      {justSent ? (
        <p className="rounded-md border border-success bg-success-soft px-4 py-3 font-medium text-success">
          {REQUEST_SENT_MESSAGE}
        </p>
      ) : null}
      {children}
    </div>
  );
}
