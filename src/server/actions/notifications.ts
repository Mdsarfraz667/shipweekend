"use server";

import { revalidatePath } from "next/cache";
import { createLogger } from "@/lib/logger";
import { requireUser } from "@/server/auth/session";
import { getDeps } from "@/server/deps";
import type { Result } from "@/server/result";
import { markAllNotificationsRead, markNotificationRead } from "@/server/services/notifications";

/*
 * Thin server actions for /notifications (docs/PLAN.md §1). The user id always comes from
 * the session; the notification id from the form is only an input the service re-checks
 * against that user.
 */

export type NotificationFormState = {
  status: "idle" | "success" | "error";
  message?: string;
};

const RETURN_TO = "/notifications";
const log = createLogger("notifications");
const UNEXPECTED = "Something went wrong. Please try again.";

async function run<T>(label: string, call: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await call();
  } catch (error) {
    log.error(`${label} failed`, { error });
    return { ok: false, error: { code: "INTERNAL", message: UNEXPECTED } };
  }
}

/** The bell count lives in the root layout, so refresh from the layout down. */
function revalidateNotifications(): void {
  revalidatePath("/", "layout");
}

export async function markNotificationReadAction(
  _prev: NotificationFormState,
  formData: FormData,
): Promise<NotificationFormState> {
  const user = await requireUser(RETURN_TO);
  const id = formData.get("id");
  const result = await run("markNotificationRead", () => markNotificationRead(user.id, { id }, getDeps()));
  if (!result.ok) return { status: "error", message: result.error.message };
  revalidateNotifications();
  return { status: "success", message: "Marked as read." };
}

export async function markAllNotificationsReadAction(
  _prev: NotificationFormState,
  formData: FormData,
): Promise<NotificationFormState> {
  void formData;
  const user = await requireUser(RETURN_TO);
  const result = await run("markAllNotificationsRead", () => markAllNotificationsRead(user.id, {}, getDeps()));
  if (!result.ok) return { status: "error", message: result.error.message };
  revalidateNotifications();
  const { count } = result.data;
  return {
    status: "success",
    message: count === 0 ? "Nothing was unread." : `Marked ${count} notification${count === 1 ? "" : "s"} as read.`,
  };
}
