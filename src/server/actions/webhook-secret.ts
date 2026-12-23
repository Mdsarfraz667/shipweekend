"use server";

import { requireUser } from "@/server/auth/session";
import { getDeps } from "@/server/deps";
import { revealWebhookSecret } from "@/server/services/webhook-secret";

export type WebhookSecretState = {
  status: "idle" | "success" | "error";
  message?: string;
  /** Only in the answer to the team owner's own request; never part of a page (D-034). */
  webhookSecret?: string;
};

/** Reads only, so nothing is revalidated: the page must stay free of the secret. */
export async function revealWebhookSecretAction(_prev: WebhookSecretState, formData: FormData): Promise<WebhookSecretState> {
  const user = await requireUser();
  const teamId = formData.get("teamId");
  const result = await revealWebhookSecret(user.id, { teamId: typeof teamId === "string" ? teamId : "" }, getDeps());
  if (!result.ok) return { status: "error", message: result.error.message };
  return { status: "success", webhookSecret: result.data.webhookSecret };
}
