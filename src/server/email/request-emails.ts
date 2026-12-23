import "server-only";
import { SEND_TIMEOUT_MS } from "@/config/email";
import { appOrigin, authSecret } from "@/config/env";
import { createLogger } from "@/lib/logger";
import { db } from "@/server/db";
import type { Deps } from "@/server/deps";
import { buildRequestEmail, isUsableAddress, type RequestEmailType } from "@/server/email/messages";
import type { EmailMessage, EmailSender } from "@/server/email/sender";
import { signUnsubscribeToken } from "@/server/email/unsubscribe-token";
import type { Result } from "@/server/result";
import type { NotificationRow } from "@/server/services/notifications";

/*
 * Emails for join requests, sent after the commit (docs/DECISIONS.md D-033). They mirror the
 * in-app rows: whoever gets a "received", "accepted" or "declined" notification gets the email.
 * Best effort: if the process stops between commit and send, the email is lost and the
 * notification row, written in the transaction, is what remains.
 */

const log = createLogger("email");

/** Collects the rows a transaction writes; nothing is sent from inside it. */
export type RequestEmailQueue = { add(rows: readonly NotificationRow[]): void };

type RequestEmailRow = NotificationRow & { type: RequestEmailType; ideaId: string };

function isRequestEmailRow(row: NotificationRow): row is RequestEmailRow {
  return (
    Boolean(row.ideaId) &&
    (row.type === "JOIN_REQUEST_RECEIVED" ||
      row.type === "JOIN_REQUEST_ACCEPTED" ||
      row.type === "JOIN_REQUEST_DECLINED")
  );
}

/**
 * Runs `transact` (which commits its own transaction) and, only when it returned ok, hands
 * the collected emails to `deps.defer`. A refusal or a throw sends nothing.
 */
export async function withRequestEmails<T>(
  deps: Deps,
  transact: (emails: RequestEmailQueue) => Promise<Result<T>>,
): Promise<Result<T>> {
  const queued: NotificationRow[] = [];
  const result = await transact({ add: (rows) => void queued.push(...rows) });
  const rows = queued.filter(isRequestEmailRow);
  if (result.ok && rows.length > 0) await deps.defer(() => deliverRequestEmails(rows, deps.email));
  return result;
}

/** Error name only: a provider's message can hold the address or the email, in forms the logger does not know. */
function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

let warnedNoSender = false;

/** Never rejects. */
async function deliverRequestEmails(rows: readonly RequestEmailRow[], sender: EmailSender | null): Promise<void> {
  if (!sender) {
    if (!warnedNoSender) log.warn("no provider is configured (EMAIL_PROVIDER): emails are skipped");
    warnedNoSender = true;
    return;
  }
  const origin = appOrigin();
  const secret = authSecret();
  if (!origin || !secret) {
    log.error("skipped: AUTH_URL and AUTH_SECRET are needed to build the links");
    return;
  }
  // One at a time: providers limit requests per second, and one failure must not stop the rest.
  for (const row of rows) {
    try {
      await deliverOne(row, sender, { origin, secret });
    } catch (error) {
      log.error("send failed", { type: row.type, userId: row.userId, error: errorName(error) });
    }
  }
}

class EmailTimeoutError extends Error {
  override name = "EmailTimeoutError";
}

/** Rejects after SEND_TIMEOUT_MS, so a provider that never answers cannot hold up the next email. */
async function sendWithTimeout(sender: EmailSender, message: EmailMessage): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new EmailTimeoutError()), SEND_TIMEOUT_MS);
  });
  try {
    await Promise.race([sender.send(message), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Reads the address and the preference now, so a user who just switched emails off gets none. */
async function deliverOne(
  row: RequestEmailRow,
  sender: EmailSender,
  { origin, secret }: { origin: string; secret: string },
): Promise<void> {
  const recipient = await db.user.findUnique({
    where: { id: row.userId },
    select: { email: true, emailNotifications: true },
  });
  if (!recipient?.email || !recipient.emailNotifications || !isUsableAddress(recipient.email)) return;
  const idea = await db.idea.findUnique({ where: { id: row.ideaId }, select: { title: true } });
  if (!idea) return;
  const actor = row.actorId
    ? await db.user.findUnique({ where: { id: row.actorId }, select: { username: true } })
    : null;

  const token = signUnsubscribeToken(row.userId, secret);
  await sendWithTimeout(
    sender,
    buildRequestEmail({
      type: row.type,
      to: recipient.email,
      ideaTitle: idea.title,
      actorUsername: actor?.username ?? null,
      ideaId: row.ideaId,
      teamId: row.teamId ?? null,
      origin,
      unsubscribePageUrl: `${origin}/unsubscribe?token=${token}`,
      unsubscribePostUrl: `${origin}/api/unsubscribe?token=${token}`,
    }),
  );
}
