"use server";

import { revalidatePath } from "next/cache";
import { createLogger } from "@/lib/logger";
import { requireUser } from "@/server/auth/session";
import { getDeps } from "@/server/deps";
import type { ErrorCode, Result } from "@/server/result";
import { acceptRequest, declineRequest, requestToJoin } from "@/server/services/join-requests";

/*
 * Thin server actions (docs/PLAN.md §1): read the session, call one service, map the
 * Result to form state, revalidate. The acting user always comes from the session;
 * ids bound from the page (ideaId, requestId) are only inputs the service re-checks.
 */

export type JoinFormState = {
  status: "idle" | "success" | "error";
  message?: string;
  /** Result error code, e.g. GATE_FAILED to show a link to the profile page. */
  code?: ErrorCode;
  fieldErrors?: Record<string, string[]>;
  /** Submitted values, so the form keeps them after an error. */
  values?: { roleSlotId: string; message: string };
};

export type DecisionState = {
  status: "idle" | "success" | "error";
  message?: string;
};

const log = createLogger("join");
const UNEXPECTED = "Something went wrong. Please try again.";
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function ideaPath(ideaId: string): string | null {
  return ID_PATTERN.test(ideaId) ? `/ideas/${ideaId}` : null;
}

function revalidateIdea(ideaId: string): void {
  const path = ideaPath(ideaId);
  if (path) revalidatePath(path);
}

/** The owner dashboard lists pending requests and member counts (F-14). */
const DASHBOARD_PATH = "/dashboard";

/** Accept/decline change both the idea page and the dashboard, whichever one the owner used. */
function revalidateDecision(ideaId: string): void {
  revalidateIdea(ideaId);
  revalidatePath(DASHBOARD_PATH);
}

/** Runs a service call; unexpected errors are logged server-side and shown as a generic message. */
async function run<T>(label: string, call: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await call();
  } catch (error) {
    log.error(`${label} failed`, { error });
    return { ok: false, error: { code: "INTERNAL", message: UNEXPECTED } };
  }
}

function text(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

export async function requestToJoinAction(
  ideaId: string,
  _prev: JoinFormState,
  formData: FormData,
): Promise<JoinFormState> {
  const user = await requireUser(ideaPath(ideaId) ?? "/ideas");
  const values = { roleSlotId: text(formData, "roleSlotId"), message: text(formData, "message") };

  const result = await run("requestToJoin", () => requestToJoin(user.id, { ideaId, ...values }, getDeps()));
  if (!result.ok) {
    // The page is stale (role just filled, or the weekend ended since it was opened): refresh it.
    if (result.error.code === "CONFLICT" || result.error.code === "WEEKEND_OVER") revalidateIdea(ideaId);
    return {
      status: "error",
      message: result.error.message,
      code: result.error.code,
      fieldErrors: result.error.fieldErrors,
      values,
    };
  }
  revalidateIdea(result.data.ideaId);
  revalidatePath(DASHBOARD_PATH);
  return { status: "success", message: "Request sent. The owner will review it." };
}

export async function acceptRequestAction(
  requestId: string,
  ideaId: string,
): Promise<DecisionState> {
  const user = await requireUser(ideaPath(ideaId) ?? "/ideas");
  const result = await run("acceptRequest", () => acceptRequest(user.id, requestId, getDeps()));
  if (!result.ok) {
    // The list is stale (e.g. the role was just filled): refresh it behind the message.
    revalidateDecision(ideaId);
    return { status: "error", message: result.error.message };
  }
  revalidateDecision(result.data.ideaId);
  revalidatePath(`/teams/${result.data.teamId}`);
  return { status: "success", message: "Request accepted." };
}

export async function declineRequestAction(
  requestId: string,
  ideaId: string,
): Promise<DecisionState> {
  const user = await requireUser(ideaPath(ideaId) ?? "/ideas");
  const result = await run("declineRequest", () => declineRequest(user.id, requestId, getDeps()));
  if (!result.ok) {
    revalidateDecision(ideaId);
    return { status: "error", message: result.error.message };
  }
  revalidateDecision(result.data.ideaId);
  return { status: "success", message: "Request declined." };
}
