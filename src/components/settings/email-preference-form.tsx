"use client";

import { useActionState } from "react";
import { SubmitButton, cn } from "@/components/ui";
import { saveEmailPreference, type EmailPreferenceState } from "@/server/actions/email-preference";

const IDLE: EmailPreferenceState = { status: "idle" };

/** One checkbox for all emails. `key` on the input makes it follow the saved value after React resets the form. */
export function EmailPreferenceForm({ enabled }: { enabled: boolean }) {
  const [state, formAction] = useActionState(saveEmailPreference, IDLE);

  return (
    <form action={formAction} className="space-y-4">
      <div>
        <label htmlFor="email-notifications" className="flex min-h-11 items-center gap-2 font-semibold">
          <input
            key={String(enabled)}
            id="email-notifications"
            type="checkbox"
            name="emailNotifications"
            defaultChecked={enabled}
            aria-describedby="email-notifications-hint"
            className="h-5 w-5 shrink-0 accent-accent"
          />
          Email me about join requests
        </label>
        <p id="email-notifications-hint" className="text-sm text-ink-muted">
          When someone asks to join your idea, and when your own request is accepted or declined. Notifications in the
          app stay on either way.
        </p>
      </div>
      <SubmitButton variant="secondary" pendingLabel="Saving…">
        Save email setting
      </SubmitButton>
      <p
        role={state.status === "error" ? "alert" : "status"}
        className={cn("text-sm font-medium empty:hidden", state.status === "error" ? "text-danger" : "text-success")}
      >
        {state.message ?? ""}
      </p>
    </form>
  );
}
