"use client";

import { useActionState } from "react";
import { SubmitButton } from "@/components/ui";
import type { IdeaFormState } from "@/server/actions/ideas";

type CloseIdeaFormProps = {
  action: (state: IdeaFormState, formData: FormData) => Promise<IdeaFormState>;
};

/** Owner-only "Close idea" button. The server action re-checks ownership. */
export function CloseIdeaForm({ action }: CloseIdeaFormProps) {
  const [state, formAction] = useActionState<IdeaFormState, FormData>(action, {});
  return (
    <form action={formAction} className="space-y-2">
      <SubmitButton variant="danger" pendingLabel="Closing…" aria-describedby="close-idea-hint">
        Close idea
      </SubmitButton>
      <p id="close-idea-hint" className="text-sm text-ink-muted">
        Closing removes the idea from browse and stops new join requests. It cannot be reopened.
      </p>
      {state.message ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
