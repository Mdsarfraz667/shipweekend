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

function reporting(action: () => Promise<DecisionState>, onSuccess: () => void): () => Promise<DecisionState> {
  return async () => {
    const state = await action();
    if (state.status === "success") onSuccess();
    return state;
  };
}

/**
 * Accept / Decline for one pending join request. Calls the existing server actions
 * (src/server/actions/join-requests.ts), so the idea page and the dashboard share every
 * permission check, lock and rule; this component only renders the buttons and errors.
 */
export function RequestDecision({ requestId, ideaId, acceptLabel, declineLabel, idPrefix, onDecided }: RequestDecisionProps) {
  // Without onDecided the bound server actions are used as they are, so the forms also
  // work before hydration (progressive enhancement, as the idea page always did). With
  // onDecided they are wrapped to report success: the decided item is removed in the same
  // commit that carries the result, so it cannot report it from an effect.
  const acceptBound = acceptRequestAction.bind(null, requestId, ideaId);
  const declineBound = declineRequestAction.bind(null, requestId, ideaId);
  const [acceptState, accept, accepting] = useActionState(
    onDecided ? reporting(acceptBound, () => onDecided("accepted")) : acceptBound,
    IDLE,
  );
  const [declineState, decline, declining] = useActionState(
    onDecided ? reporting(declineBound, () => onDecided("declined")) : declineBound,
    IDLE,
  );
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
