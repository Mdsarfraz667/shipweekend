import "server-only";
import { z } from "zod";
import { authSecret } from "@/config/env";
import { db } from "@/server/db";
import type { Deps } from "@/server/deps";
import { verifyUnsubscribeToken } from "@/server/email/unsubscribe-token";
import { err, fromZodError, ok, type Result } from "@/server/result";

/*
 * The one email switch per user, for all three join-request emails (docs/DECISIONS.md D-033).
 * It is changed either by the signed-in user or by the signed token from an email.
 */

export const emailPreferenceSchema = z.object({
  emailNotifications: z.boolean({ error: "Choose whether to get emails." }),
});

export type EmailPreference = z.output<typeof emailPreferenceSchema>;

/** Changes the actor's own setting; the input has no user id. */
export async function updateEmailPreference(
  actorId: string,
  input: unknown,
  deps: Deps,
): Promise<Result<EmailPreference>> {
  void deps;
  const parsed = emailPreferenceSchema.safeParse(input);
  if (!parsed.success) return fromZodError(parsed.error);
  const { emailNotifications } = parsed.data;
  const updated = await db.user.updateMany({ where: { id: actorId }, data: { emailNotifications } });
  return updated.count === 1 ? ok({ emailNotifications }) : err("NOT_FOUND", "That account does not exist.");
}

/** Who an unsubscribe token belongs to, or null when it was not signed by this app. */
function tokenUserId(token: unknown): string | null {
  const secret = authSecret();
  return secret ? verifyUnsubscribeToken(token, secret) : null;
}

/** Signed by this app. Also true for a deleted account; never reads the database. */
export function isValidUnsubscribeToken(token: unknown): boolean {
  return tokenUserId(token) !== null;
}

/** Read only: what the unsubscribe page shows. Null for a bad token or a deleted account. */
export async function getEmailPreferenceByToken(token: unknown): Promise<EmailPreference | null> {
  const id = tokenUserId(token);
  if (!id) return null;
  return db.user.findUnique({ where: { id }, select: { emailNotifications: true } });
}

/** Switches emails off for the token's user. Repeating it, or a deleted account, is still ok. */
export async function unsubscribeByToken(token: unknown): Promise<Result<void>> {
  const id = tokenUserId(token);
  if (!id) return err("NOT_FOUND", "This unsubscribe link is not valid.");
  await db.user.updateMany({ where: { id }, data: { emailNotifications: false } });
  return ok();
}
