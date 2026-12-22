import "server-only";
import { z } from "zod";
import type { NotificationType, Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import type { Deps } from "@/server/deps";
import { err, fromZodError, ok, type Result } from "@/server/result";

/*
 * In-app notifications (docs/FEATURES.md F-13, docs/DECISIONS.md D-021).
 *
 * Writing: services call `notify(tx, rows)` with their own transaction client, so a
 * notification is committed exactly when its event is, and rolled back with it.
 * Reading/marking: the user id always comes from the session (actorId); a row that
 * belongs to someone else is reported as NOT_FOUND, never as "forbidden".
 */

export type NotificationRow = {
  /** Recipient. */
  userId: string;
  type: NotificationType;
  /** Who caused it (null when nobody in particular). Never notified about their own action. */
  actorId: string | null;
  ideaId?: string | null;
  teamId?: string | null;
};

/**
 * Inserts notifications inside the caller's transaction. Rows addressed to their own actor
 * are dropped: nobody is told about what they just did.
 */
export async function notify(tx: Prisma.TransactionClient, rows: readonly NotificationRow[], now: Date): Promise<number> {
  const data = rows
    .filter((row) => row.userId !== row.actorId)
    .map((row) => ({
      userId: row.userId,
      type: row.type,
      actorId: row.actorId,
      ideaId: row.ideaId ?? null,
      teamId: row.teamId ?? null,
      createdAt: now,
    }));
  if (data.length === 0) return 0;
  const created = await tx.notification.createMany({ data });
  return created.count;
}

/** One DECLINED row per requester; used by decline, close, start and auto-declines on accept. */
export function declinedRows(
  requests: ReadonlyArray<{ userId: string }>,
  context: { actorId: string; ideaId: string },
): NotificationRow[] {
  return requests.map((request) => ({
    userId: request.userId,
    type: "JOIN_REQUEST_DECLINED" as const,
    actorId: context.actorId,
    ideaId: context.ideaId,
  }));
}

// ---------------------------------------------------------------------------
// Mark as read
// ---------------------------------------------------------------------------

const ID_MAX_LENGTH = 64;

export const markNotificationReadSchema = z.object({
  id: z
    .string({ error: "Missing notification." })
    .trim()
    .min(1, { error: "Missing notification." })
    .max(ID_MAX_LENGTH, { error: "Invalid notification." }),
});

export type MarkNotificationReadInput = z.input<typeof markNotificationReadSchema>;

const NOT_FOUND_MESSAGE = "That notification does not exist.";

/**
 * Marks one of the actor's own notifications as read. Conditional on userId, so another
 * user's id changes nothing and returns NOT_FOUND. Marking an already read row is a no-op.
 */
export async function markNotificationRead(
  actorId: string,
  input: unknown,
  deps: Deps,
): Promise<Result<{ id: string }>> {
  const parsed = markNotificationReadSchema.safeParse(input);
  if (!parsed.success) return fromZodError(parsed.error);
  const { id } = parsed.data;

  const updated = await db.notification.updateMany({
    where: { id, userId: actorId, readAt: null },
    data: { readAt: deps.now() },
  });
  if (updated.count === 1) return ok({ id });

  // Nothing changed: either already read (fine) or not this user's row (indistinguishable from missing).
  const own = await db.notification.findFirst({ where: { id, userId: actorId }, select: { id: true } });
  return own ? ok({ id }) : err("NOT_FOUND", NOT_FOUND_MESSAGE);
}

/** Marks every unread notification of the actor as read. Returns how many changed. */
export async function markAllNotificationsRead(
  actorId: string,
  input: unknown,
  deps: Deps,
): Promise<Result<{ count: number }>> {
  void input;
  const updated = await db.notification.updateMany({
    where: { userId: actorId, readAt: null },
    data: { readAt: deps.now() },
  });
  return ok({ count: updated.count });
}
