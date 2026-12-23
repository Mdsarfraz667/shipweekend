"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/server/auth/session";
import { getDeps } from "@/server/deps";
import { confirmParticipation } from "@/server/services/participation";

export type ConfirmParticipationState = {
  status: "idle" | "success" | "error";
  message?: string;
};

/** "yes" → true, "no" → false; anything else is passed through so Zod rejects it. */
function parseTookPart(value: FormDataEntryValue | null): unknown {
  if (value === "yes") return true;
  if (value === "no") return false;
  return value;
}

/**
 * Thin action: the confirmer is always the signed-in user (never from the form).
 * All rules live in the service.
 */
export async function confirmParticipationAction(
  _prev: ConfirmParticipationState,
  formData: FormData,
): Promise<ConfirmParticipationState> {
  const user = await requireUser();
  const result = await confirmParticipation(
    user.id,
    {
      teamId: formData.get("teamId"),
      subjectId: formData.get("subjectId"),
      tookPart: parseTookPart(formData.get("tookPart")),
    },
    getDeps(),
  );
  if (!result.ok) return { status: "error", message: result.error.message };

  revalidatePath(`/teams/${result.data.teamId}`);
  revalidatePath("/u/[username]/(found)", "page");
  return { status: "success", message: "Answer saved." };
}
