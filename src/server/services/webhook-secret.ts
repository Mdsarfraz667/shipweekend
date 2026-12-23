import "server-only";
import { z } from "zod";
import { githubWebhookSecret } from "@/config/env";
import { RATE_LIMITS } from "@/config/rate-limits";
import { recordIdSchema } from "@/lib/record-id";
import { deriveTeamWebhookSecret } from "@/lib/webhook-secret";
import type { Deps } from "@/server/deps";
import { enforceRateLimit } from "@/server/rate-limit/guard";
import { err, fromZodError, ok, type Result } from "@/server/result";
import { requireRole } from "@/server/services/teams";

const revealWebhookSecretSchema = z.object({ teamId: recordIdSchema });

export type RevealWebhookSecretInput = z.input<typeof revealWebhookSecretSchema>;

/**
 * Owner only: the secret to paste into the webhook settings of the team's repository
 * (docs/DECISIONS.md D-034). The only way it ever leaves the server. Never log the result.
 */
export async function revealWebhookSecret(
  actorId: string,
  input: RevealWebhookSecretInput,
  deps: Pick<Deps, "now">,
): Promise<Result<{ webhookSecret: string }>> {
  const parsed = revealWebhookSecretSchema.safeParse(input);
  if (!parsed.success) return fromZodError(parsed.error, "That team does not exist.");

  const gate = await requireRole(parsed.data.teamId, actorId, "owner");
  if (!gate.ok) return gate.result;

  const limited = await enforceRateLimit(RATE_LIMITS.webhookSecret, actorId, deps.now());
  if (!limited.ok) return limited;

  const appSecret = githubWebhookSecret();
  if (!appSecret) return err("RULE_VIOLATION", "Webhook secret is not configured on this server.");
  return ok({ webhookSecret: deriveTeamWebhookSecret(appSecret, gate.access.team.id) });
}
