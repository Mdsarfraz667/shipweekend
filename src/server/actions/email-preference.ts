"use server";

import { revalidatePath } from "next/cache";
import { createLogger } from "@/lib/logger";
import { requireUser } from "@/server/auth/session";
import { getDeps } from "@/server/deps";
import { updateEmailPreference } from "@/server/services/email-preference";

export type EmailPreferenceState = {
  status: "idle" | "success" | "error";
  message?: string;
};

const log = createLogger("email");
const SETTINGS_PATH = "/settings/profile";

/** Thin action: session → service → form state. An unticked checkbox sends no field at all. */
export async function saveEmailPreference(
  _prev: EmailPreferenceState,
  formData: FormData,
): Promise<EmailPreferenceState> {
  const user = await requireUser(SETTINGS_PATH);
  const emailNotifications = formData.get("emailNotifications") === "on";
  try {
    const result = await updateEmailPreference(user.id, { emailNotifications }, getDeps());
    if (!result.ok) return { status: "error", message: result.error.message };
  } catch (error) {
    log.error("saveEmailPreference failed", { error });
    return { status: "error", message: "Something went wrong. Please try again." };
  }
  revalidatePath(SETTINGS_PATH);
  return { status: "success", message: emailNotifications ? "Emails are on." : "Emails are off." };
}
