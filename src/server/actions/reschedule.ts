"use server";

import { revalidatePath } from "next/cache";
import { formatWeekendDate } from "@/lib/format-date";
import { createLogger } from "@/lib/logger";
import { requireUser } from "@/server/auth/session";
import { getDeps } from "@/server/deps";
import type { Result } from "@/server/result";
import { rescheduleIdea, type RescheduleIdeaData } from "@/server/services/reschedule";

export type RescheduleFormState = { status: "idle" } | { status: "success" | "error"; message: string };

const log = createLogger("ideas");
const UNEXPECTED = "Something went wrong. Please try again.";

async function reschedule(actorId: string, ideaId: unknown): Promise<Result<RescheduleIdeaData>> {
  try {
    return await rescheduleIdea(actorId, { ideaId }, getDeps());
  } catch (error) {
    log.error("rescheduleIdea failed", { error });
    return { ok: false, error: { code: "INTERNAL", message: UNEXPECTED } };
  }
}

/** Thin: session → service → form state. Only the idea id comes from the form, never a date. */
export async function rescheduleIdeaAction(
  _prev: RescheduleFormState,
  formData: FormData,
): Promise<RescheduleFormState> {
  const user = await requireUser("/dashboard");
  const result = await reschedule(user.id, formData.get("ideaId"));
  if (!result.ok) {
    // The page may be stale (already moved in another tab): refresh it behind the message.
    revalidatePath("/ideas/[id]/(found)", "page");
    revalidatePath("/dashboard");
    return { status: "error", message: result.error.message };
  }
  const { ideaId, teamId, weekendDate } = result.data;
  for (const path of ["/", "/ideas", `/ideas/${ideaId}`, "/dashboard", `/teams/${teamId}`]) revalidatePath(path);
  return {
    status: "success",
    message: `Moved to ${formatWeekendDate(weekendDate)}. Team members and pending requesters have been told.`,
  };
}
