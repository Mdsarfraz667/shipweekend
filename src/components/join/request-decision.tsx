"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui";
import { acceptRequestAction, declineRequestAction, type DecisionState } from "@/server/actions/join-requests";

export type RequestDecisionProps = {
  requestId: string;
  ideaId: string;
  /** Accessible names, e.g. "Accept Ada as Backend": several requests share one page. */
  acceptLabel: string;
  declineLabel: string;
  /** Id prefix for the error message (the request's title id). */
  idPrefix: string;
  /** Called after a successful decision, before the revalidated list replaces this item. */
  onDecided?: (outcome: "accepted" | "declined") => void;
};

const IDLE: DecisionState = { status: "idle" };

/**
 * Accept / Decline for one pending join request. Calls the existing server actions
 * (src/server/actions/join-requests.ts), so the idea page and the dashboard share every
 * permission check, lock and rule; this component only renders the buttons and errors.
 */
export function RequestDecision({ requestId, ideaId, acceptLabel, declineLabel, idPrefix, onDecided }: RequestDecisionProps) {
  const [acceptState, accept, accepting] = useActionState(async () => {
    const state = await acceptRequestAction(requestId, ideaId);
    if (state.status === "success") onDecided?.("accepted");
    return state;
  }, IDLE);
  const [declineState, decline, declining] = useActionState(async () => {
    const state = await declineRequestAction(requestId, ideaId);
    if (state.status === "success") onDecided?.("declined");
    return state;
  }, IDLE);
  const busy = accepting || declining;
  const error = [acceptState, declineState].find((s) => s.status === "error")?.message;
  const errorId = `${idPrefix}-error`;

  return (
    <>
      <div className="mt-3 flex flex-wrap gap-2">
        <form action={accept}>
          <Button
            type="submit"
            size="sm"
            disabled={busy}
            aria-label={accepting ? undefined : acceptLabel}
            aria-describedby={error ? errorId : undefined}
          >
            {accepting ? "Accepting…" : "Accept"}
          </Button>
        </form>
        <form action={decline}>
          <Button type="submit" size="sm" variant="secondary" disabled={busy} aria-label={declining ? undefined : declineLabel}>
            {declining ? "Declining…" : "Decline"}
          </Button>
        </form>
      </div>
      {error ? (
        <p id={errorId} role="alert" className="mt-2 text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
    </>
  );
}
