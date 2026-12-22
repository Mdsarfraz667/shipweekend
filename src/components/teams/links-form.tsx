"use client";

import { useActionState, useRef } from "react";
import { Field, Input, SubmitButton, useFocusFirstInvalid } from "@/components/ui";
import { TEAM_LIMITS } from "@/config/teams";
import { updateTeamSettingsAction } from "@/server/actions/teams";
import { FormMessage, INITIAL_FORM_STATE } from "./form-message";

type LinksFormProps = { teamId: string; repoUrl: string | null; chatUrl: string | null };

/** Owner-only form for the repository and chat links. Empty clears a link. */
export function LinksForm({ teamId, repoUrl, chatUrl }: LinksFormProps) {
  const [state, formAction] = useActionState(updateTeamSettingsAction, INITIAL_FORM_STATE);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusFirstInvalid(formRef, state);
  return (
    <form ref={formRef} action={formAction} className="space-y-3" noValidate>
      <input type="hidden" name="teamId" value={teamId} />
      <Field id="team-repo" label="Repository link" hint="https:// only. Leave empty to remove." error={state.fieldErrors?.repoUrl}>
        {(p) => (
          <Input
            {...p}
            name="repoUrl"
            type="url"
            inputMode="url"
            defaultValue={state.values?.repoUrl ?? repoUrl ?? ""}
            maxLength={TEAM_LIMITS.urlMax}
            placeholder="https://github.com/you/project"
          />
        )}
      </Field>
      <Field id="team-chat" label="Team chat link" hint="https:// only. Leave empty to remove." error={state.fieldErrors?.chatUrl}>
        {(p) => (
          <Input
            {...p}
            name="chatUrl"
            type="url"
            inputMode="url"
            defaultValue={state.values?.chatUrl ?? chatUrl ?? ""}
            maxLength={TEAM_LIMITS.urlMax}
            placeholder="https://discord.gg/…"
          />
        )}
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton variant="secondary" size="sm" pendingLabel="Saving…">
          Save links
        </SubmitButton>
        <FormMessage state={state} />
      </div>
    </form>
  );
}
