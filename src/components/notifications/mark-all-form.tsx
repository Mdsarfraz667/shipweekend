"use client";

import { useActionState, useEffect } from "react";
import { SubmitButton, cn } from "@/components/ui";
import { markAllNotificationsReadAction, type NotificationFormState } from "@/server/actions/notifications";

const IDLE: NotificationFormState = { status: "idle" };

/**
 * "Mark all as read". The button is only shown while something is unread; after a
 * successful submit it disappears, so focus moves to the page heading (`headingId`)
 * and the result is read out from the status message next to it.
 */
export function MarkAllForm({ unread, headingId }: { unread: number; headingId: string }) {
  const [state, formAction] = useActionState(markAllNotificationsReadAction, IDLE);

  useEffect(() => {
    if (state.status === "success") document.getElementById(headingId)?.focus();
  }, [state, headingId]);

  return (
    <div className="flex flex-wrap items-center gap-3">
      {unread > 0 ? (
        <form action={formAction}>
          <SubmitButton size="sm" pendingLabel="Marking all…">
            Mark all as read
          </SubmitButton>
        </form>
      ) : null}
      <p
        role={state.status === "error" ? "alert" : "status"}
        className={cn("text-sm font-medium empty:hidden", state.status === "error" ? "text-danger" : "text-success")}
      >
        {state.status === "idle" ? "" : state.message}
      </p>
    </div>
  );
}
