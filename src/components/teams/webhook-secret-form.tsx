"use client";

import { useActionState, useEffect, useRef } from "react";
import { Field, Input, SubmitButton } from "@/components/ui";
import { revealWebhookSecretAction } from "@/server/actions/webhook-secret";
import { FormMessage, INITIAL_FORM_STATE } from "./form-message";

/** Owner only: asks the server for the team's webhook secret and shows it until the page is left (D-034). */
export function WebhookSecretForm({ teamId }: { teamId: string }) {
  const [state, formAction] = useActionState(revealWebhookSecretAction, INITIAL_FORM_STATE);
  const secretRef = useRef<HTMLInputElement>(null);
  const { webhookSecret } = state;

  // The button is gone once the secret is shown: move the focus to what replaced it, ready to copy.
  useEffect(() => {
    if (webhookSecret) secretRef.current?.focus();
  }, [webhookSecret]);

  if (webhookSecret) {
    return (
      <Field
        id="webhook-secret"
        label="Webhook secret"
        hint="Copy it into GitHub's Secret field. Treat it like a password: anyone who has it can add repo activity to this team's page."
      >
        {(p) => (
          <Input
            {...p}
            ref={secretRef}
            readOnly
            value={webhookSecret}
            onFocus={(event) => event.currentTarget.select()}
            autoComplete="off"
            spellCheck={false}
            className="font-mono text-sm"
          />
        )}
      </Field>
    );
  }
  return (
    <form action={formAction} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="teamId" value={teamId} />
      <SubmitButton variant="secondary" size="sm" pendingLabel="Loading…">
        Show webhook secret
      </SubmitButton>
      <FormMessage state={state} />
    </form>
  );
}
