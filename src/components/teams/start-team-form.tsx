"use client";

import { useActionState } from "react";
import { SubmitButton } from "@/components/ui";
import { startTeamAction } from "@/server/actions/teams";
import { FormMessage, INITIAL_FORM_STATE } from "./form-message";

type StartTeamFormProps = { teamId: string; hasGoal: boolean };

/**
 * Owner-only. Disabled (with the reason) until a goal exists; the server
 * rejects a start without a goal anyway.
 */
export function StartTeamForm({ teamId, hasGoal }: StartTeamFormProps) {
  const [state, formAction] = useActionState(startTeamAction, INITIAL_FORM_STATE);
  const hintId = "start-team-hint";
  return (
    <form action={formAction} className="space-y-2">
      <input type="hidden" name="teamId" value={teamId} />
      <SubmitButton disabled={!hasGoal} aria-describedby={hintId} pendingLabel="Starting…">
        Start the team
      </SubmitButton>
      <p id={hintId} className="text-sm text-ink-muted">
        {hasGoal
          ? "Starting locks in the plan: the build weekend is on."
          : "Set the goal first — a team cannot start without one."}
      </p>
      <FormMessage state={state} />
    </form>
  );
}
