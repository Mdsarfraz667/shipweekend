"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/server/auth/session";
import { getDeps } from "@/server/deps";
import { submitDemo } from "@/server/services/demos";

export type DemoFormValues = {
  liveUrl: string;
  repoUrl: string;
  description: string;
  screenshotUrl: string;
};

export type DemoFormState = {
  status: "idle" | "success" | "error";
  message?: string;
  fieldErrors?: Record<string, string[]>;
  /** What was submitted, so the form keeps the user's input after a failed submit. */
  values?: DemoFormValues;
  demoId?: string;
};

function text(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

/**
 * Thin server action for the demo form (used with useActionState).
 * The signed-in user comes from the session, never from the form; the
 * service re-checks membership, team status and the deadline.
 */
export async function submitDemoAction(_prev: DemoFormState, formData: FormData): Promise<DemoFormState> {
  const user = await requireUser();
  const teamId = text(formData, "teamId");
  const values: DemoFormValues = {
    liveUrl: text(formData, "liveUrl"),
    repoUrl: text(formData, "repoUrl"),
    description: text(formData, "description"),
    screenshotUrl: text(formData, "screenshotUrl"),
  };

  const result = await submitDemo(user.id, { teamId, ...values }, getDeps());
  if (!result.ok) {
    return { status: "error", message: result.error.message, fieldErrors: result.error.fieldErrors, values };
  }

  revalidatePath(`/teams/${teamId}`);
  revalidatePath("/demos");
  revalidatePath(`/demos/${result.data.demoId}`);
  return { status: "success", message: "Demo saved. It is live in the gallery.", values, demoId: result.data.demoId };
}
