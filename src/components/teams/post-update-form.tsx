"use client";

import { useActionState, useRef } from "react";
import { Field, SubmitButton, Textarea, useFocusFirstInvalid } from "@/components/ui";
import { TEAM_LIMITS } from "@/config/teams";
import { postUpdateAction } from "@/server/actions/teams";
import { FormMessage, INITIAL_FORM_STATE } from "./form-message";

/** Members only. React clears the form after a successful post; on error the text is echoed back. */
export function PostUpdateForm({ teamId }: { teamId: string }) {
  const [state, formAction] = useActionState(postUpdateAction, INITIAL_FORM_STATE);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusFirstInvalid(formRef, state);
  return (
    <form ref={formRef} action={formAction} className="space-y-3" noValidate>
      <input type="hidden" name="teamId" value={teamId} />
      <Field
        id="new-update-body"
        label="Post an update"
        hint={`Up to ${TEAM_LIMITS.updateBodyMax} characters.`}
        error={state.fieldErrors?.body}
        required
      >
        {(p) => (
          <Textarea
            {...p}
            name="body"
            rows={3}
            defaultValue={state.values?.body ?? ""}
            maxLength={TEAM_LIMITS.updateBodyMax}
            placeholder="Auth works end to end. Next: the idea form."
            required
          />
        )}
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton size="sm" pendingLabel="Posting…">
          Post update
        </SubmitButton>
        <FormMessage state={state} />
      </div>
    </form>
  );
}
