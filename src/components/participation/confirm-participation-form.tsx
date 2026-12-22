"use client";

import { useActionState } from "react";
import { SubmitButton } from "@/components/ui";
import {
  confirmParticipationAction,
  type ConfirmParticipationState,
} from "@/server/actions/participation";

type ConfirmParticipationFormProps = {
  teamId: string;
  subjectId: string;
  subjectName: string;
};

const initialState: ConfirmParticipationState = { status: "idle" };

/** "Took part" / "Did not take part" for one teammate. The confirmer is the session user. */
export function ConfirmParticipationForm({ teamId, subjectId, subjectName }: ConfirmParticipationFormProps) {
  const [state, formAction, pending] = useActionState(confirmParticipationAction, initialState);

  return (
    <form action={formAction} className="flex flex-col gap-2 sm:items-end">
      <input type="hidden" name="teamId" value={teamId} />
      <input type="hidden" name="subjectId" value={subjectId} />
      <div className="flex flex-wrap gap-2">
        <SubmitButton name="tookPart" value="yes" size="sm" variant="primary" pendingLabel="Saving…">
          Took part<span className="sr-only">: {subjectName}</span>
        </SubmitButton>
        <SubmitButton name="tookPart" value="no" size="sm" variant="secondary" pendingLabel="Saving…">
          Did not take part<span className="sr-only">: {subjectName}</span>
        </SubmitButton>
      </div>
      <p
        role="status"
        aria-live="polite"
        className={state.status === "error" ? "text-sm text-danger" : "text-sm text-ink-muted"}
      >
        {pending ? `Saving your answer for ${subjectName}…` : (state.message ?? "")}
      </p>
    </form>
  );
}
