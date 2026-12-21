"use client";

import { useActionState } from "react";
import { SubmitButton } from "@/components/ui";
import { recheckGate, type RecheckGateState } from "@/server/actions/gate";

const INITIAL_STATE: RecheckGateState = { status: "idle" };

/** Runs a fresh GitHub check (server-side cooldown). The message region is always present so it is announced. */
export function RecheckButton({ label }: { label: string }) {
  const [state, action] = useActionState(recheckGate, INITIAL_STATE);
  const tone = state.status === "rate_limited" || state.status === "error" ? "text-ink" : "text-ink-muted";

  return (
    <form action={action} className="mt-5 flex flex-col items-start gap-2">
      <SubmitButton variant="secondary" pendingLabel="Checking GitHub…">
        {label}
      </SubmitButton>
      <p role="status" aria-live="polite" className={`min-h-5 text-sm ${tone}`} data-testid="gate-recheck-message">
        {state.message ?? ""}
      </p>
    </form>
  );
}
