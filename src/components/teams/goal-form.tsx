"use client";

import { useActionState } from "react";
import { Field, Input, SubmitButton } from "@/components/ui";
import { GOAL_PREFIX, TEAM_LIMITS } from "@/config/teams";
import { updateTeamSettingsAction } from "@/server/actions/teams";
import { FormMessage, INITIAL_FORM_STATE } from "./form-message";

type GoalFormProps = { teamId: string; goal: string | null };

/** Owner-only inline form for the goal ("By Sunday, a user can ___"). */
export function GoalForm({ teamId, goal }: GoalFormProps) {
  const [state, formAction] = useActionState(updateTeamSettingsAction, INITIAL_FORM_STATE);
  return (
    <form action={formAction} className="space-y-3" noValidate>
      <input type="hidden" name="teamId" value={teamId} />
      <Field
        id="team-goal"
        label={`${GOAL_PREFIX} …`}
        hint={`Finish the sentence in ${TEAM_LIMITS.goalMin}–${TEAM_LIMITS.goalMax} characters.`}
        error={state.fieldErrors?.goal}
      >
        {(p) => (
          <Input
            {...p}
            name="goal"
            defaultValue={state.values?.goal ?? goal ?? ""}
            maxLength={TEAM_LIMITS.goalMax}
            placeholder="sign up and post their first idea"
            required
          />
        )}
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton variant="secondary" size="sm" pendingLabel="Saving…">
          Save goal
        </SubmitButton>
        <FormMessage state={state} />
      </div>
    </form>
  );
}
