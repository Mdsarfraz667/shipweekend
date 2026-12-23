import "server-only";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { isWeekendOver } from "@/lib/dates";
import { rescheduleTarget } from "@/lib/missed-weekend";
import { db } from "@/server/db";
import type { Deps } from "@/server/deps";
import { err, fromZodError, ok, type Result } from "@/server/result";
import { notify } from "@/server/services/notifications";
import { lockTeam, TEAM_LOCK_TX_OPTIONS, translateOrThrow } from "@/server/services/team-lock";

/*
 * "Move to the next weekend" (docs/FEATURES.md F-18, docs/DECISIONS.md D-026). Only a missed
 * idea can move: OPEN, team FORMING, weekend over. The new date is computed here from
 * deps.now(); the client never sends one.
 */

const ID_MAX_LENGTH = 64;

export const rescheduleIdeaSchema = z.object({
  ideaId: z
    .string({ error: "Missing idea." })
    .trim()
    .min(1, { error: "Missing idea." })
    .max(ID_MAX_LENGTH, { error: "Invalid idea." }),
});

export type RescheduleIdeaData = { ideaId: string; teamId: string; weekendDate: Date };

const MESSAGES = {
  notFound: "This idea does not exist.",
  ownerOnly: "Only the owner can move this idea.",
  closed: "This idea is closed, so it cannot be moved.",
  started: "This team has already started, so its weekend cannot be moved.",
  notOver: "This weekend is not over, so there is nothing to move.",
} as const;

/** Moves a missed idea to the coming Saturday. Members and requests are kept and told about it. */
export async function rescheduleIdea(
  actorId: string,
  input: unknown,
  deps: Deps,
): Promise<Result<RescheduleIdeaData>> {
  const parsed = rescheduleIdeaSchema.safeParse(input);
  if (!parsed.success) return fromZodError(parsed.error);
  const { ideaId } = parsed.data;

  // Owner check outside the lock, so strangers never queue on the team row. ownerId never changes.
  const idea = await db.idea.findUnique({
    where: { id: ideaId },
    select: { ownerId: true, team: { select: { id: true } } },
  });
  if (!idea?.team) return err("NOT_FOUND", MESSAGES.notFound);
  if (idea.ownerId !== actorId) return err("FORBIDDEN", MESSAGES.ownerOnly);
  const teamId = idea.team.id;

  try {
    return await db.$transaction(
      (tx) => rescheduleUnderLock(tx, { actorId, ideaId, teamId, now: deps.now() }),
      TEAM_LOCK_TX_OPTIONS,
    );
  } catch (error) {
    return translateOrThrow(error);
  }
}

/** A second call that waited for the lock reads the new date here and is refused as "not over". */
async function rescheduleUnderLock(
  tx: Prisma.TransactionClient,
  args: { actorId: string; ideaId: string; teamId: string; now: Date },
): Promise<Result<RescheduleIdeaData>> {
  const { actorId, ideaId, teamId, now } = args;
  const team = await lockTeam(tx, teamId);
  const idea = await tx.idea.findUnique({ where: { id: ideaId }, select: { status: true, weekendDate: true } });
  if (!team || !idea) return err("NOT_FOUND", MESSAGES.notFound);
  if (idea.status !== "OPEN") return err("RULE_VIOLATION", MESSAGES.closed);
  if (team.status !== "FORMING") return err("RULE_VIOLATION", MESSAGES.started);
  if (!isWeekendOver(idea.weekendDate, now)) return err("RULE_VIOLATION", MESSAGES.notOver);

  const weekendDate = rescheduleTarget(now);
  await tx.idea.update({ where: { id: ideaId }, data: { weekendDate } });

  const members = await tx.teamMember.findMany({ where: { teamId }, select: { userId: true } });
  const pending = await tx.joinRequest.findMany({ where: { ideaId, status: "PENDING" }, select: { userId: true } });
  // The set keeps it at one row per person; notify() drops the owner, who is the actor.
  const recipients = new Set([...members, ...pending].map((row) => row.userId));
  await notify(
    tx,
    [...recipients].map((userId) => ({ userId, type: "IDEA_RESCHEDULED" as const, actorId, ideaId, teamId })),
    now,
  );
  return ok({ ideaId, teamId, weekendDate });
}
