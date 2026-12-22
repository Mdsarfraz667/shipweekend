"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/server/auth/session";
import { getDeps } from "@/server/deps";
import { recheckGateForUser } from "@/server/gate/recheck";

export type RecheckGateState = {
  status: "idle" | "done" | "rate_limited" | "error";
  message?: string;
  retryAfterSeconds?: number;
};

/**
 * "Re-check" button. Thin: the signed-in user only (no user id in the input),
 * cooldown and the forced check live in recheckGateForUser. Takes no input:
 * used with useActionState, the previous state and form data are ignored.
 */
export async function recheckGate(): Promise<RecheckGateState> {
  const user = await requireUser();
  const result = await recheckGateForUser(user.id, getDeps());

  if (!result.ok) {
    if (result.error.code === "RATE_LIMITED") {
      return { status: "rate_limited", message: result.error.message, retryAfterSeconds: result.retryAfterSeconds };
    }
    return { status: "error", message: result.error.message };
  }

  revalidatePath("/", "layout");
  const messages = {
    PASSED: "Checked just now: you are a verified developer.",
    FAILED: "Checked just now. Your numbers are below.",
    ERROR: "We could not reach GitHub. This does not count against you; try again in a minute.",
    UNCHECKED: "Checked just now.",
  } as const;
  return { status: "done", message: messages[result.data.status] };
}
