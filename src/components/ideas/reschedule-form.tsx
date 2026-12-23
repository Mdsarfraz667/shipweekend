"use client";

import { useActionState, useEffect, useRef } from "react";
import { SubmitButton, cn } from "@/components/ui";
import { rescheduleIdeaAction, type RescheduleFormState } from "@/server/actions/reschedule";

type RescheduleFormProps = {
  ideaId: string;
  title: string;
  /** True while the idea is missed. The service decides again on submit. */
  canReschedule: boolean;
};

const IDLE: RescheduleFormState = { status: "idle" };

/**
 * Owner-only "Move to the next weekend" (F-18), on the idea page and the dashboard. Parents
 * render it whether or not the idea can move: after a move the button goes away with the
 * refreshed page, but the result stays here, is announced, and takes the lost focus.
 */
export function RescheduleForm({ ideaId, title, canReschedule }: RescheduleFormProps) {
  const [state, formAction] = useActionState(rescheduleIdeaAction, IDLE);
  const messageRef = useRef<HTMLParagraphElement>(null);
  const hintId = `reschedule-hint-${ideaId}`;

  useEffect(() => {
    if (state.status !== "idle") messageRef.current?.focus();
  }, [state]);

  if (!canReschedule && state.status === "idle") return null;

  return (
    <div className="space-y-2">
      {canReschedule ? (
        <form action={formAction} className="space-y-2">
          <input type="hidden" name="ideaId" value={ideaId} />
          <SubmitButton pendingLabel="Moving…" aria-describedby={hintId}>
            Move to the next weekend<span className="sr-only">: {title}</span>
          </SubmitButton>
          <p id={hintId} className="text-sm text-ink-muted">
            This weekend has passed. Moving sets the date to the coming Saturday and keeps your team and its pending requests.
          </p>
        </form>
      ) : null}
      <p
        ref={messageRef}
        tabIndex={-1}
        role={state.status === "error" ? "alert" : "status"}
        className={cn("text-sm font-medium empty:hidden", state.status === "error" ? "text-danger" : "text-success")}
      >
        {state.status === "idle" ? "" : state.message}
      </p>
    </div>
  );
}
