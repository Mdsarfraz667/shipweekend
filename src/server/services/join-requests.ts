import "server-only";
import { z } from "zod";
import { JOIN_LIMITS } from "@/config/join";
import { RATE_LIMITS } from "@/config/rate-limits";
import type { Prisma } from "@/generated/prisma/client";
import { isWeekendOver } from "@/lib/dates";
import { MISSED_MESSAGES } from "@/lib/missed-weekend";
import { db } from "@/server/db";
import type { Deps } from "@/server/deps";
import { withRequestEmails, type RequestEmailQueue } from "@/server/email/request-emails";
import { enforceRateLimit } from "@/server/rate-limit/guard";
import { requireEligibleDeveloper } from "@/server/gate/require";
import { err, fromZodError, ok, type Result } from "@/server/result";
import { declinedRows, notify, type NotificationRow } from "@/server/services/notifications";
import { JoinAbort, lockTeam, MESSAGES, TEAM_LOCK_TX_OPTIONS, translateOrThrow, type LockedTeam } from "@/server/services/team-lock";

export { translateJoinDbError } from "@/server/services/team-lock";

/*
 * Join requests and the 4-member limit (docs/PLAN.md §4, §6; docs/notes/06-join.md).
 *
 * Every rule is checked here, on the server. The database backstops the rules that
 * can be written as constraints:
 *   JoinRequest unique(ideaId, userId)   → one request per user per idea
 *   TeamMember  unique(roleSlotId)       → one member per role slot
 *   TeamMember  unique(teamId, userId)   → nobody joins twice
 *   Team        CHECK memberCount 1..4   → never a 5th member
 * acceptRequest/declineRequest take a row lock on the Team (SELECT … FOR UPDATE) so all
 * decisions for one team run one at a time.
 * Each event writes its notifications (F-13) in the same transaction via notify().
 * The same rows are emailed after the commit by withRequestEmails() (D-033).
 */

// ---------------------------------------------------------------------------
// Input validation
// ---------------------------------------------------------------------------

const ID_MAX_LENGTH = 64;
const idSchema = (missing: string) =>
  z.string({ error: missing }).trim().min(1, missing).max(ID_MAX_LENGTH, "Invalid id.");

export const requestToJoinSchema = z.object({
  ideaId: idSchema("Missing idea."),
  roleSlotId: idSchema("Choose a role."),
  message: z
    .string()
    .trim()
    .max(JOIN_LIMITS.messageMaxLength, `Keep your message under ${JOIN_LIMITS.messageMaxLength} characters.`)
    .nullish()
    .transform((value) => (value ? value : null)),
});

export type RequestToJoinInput = z.input<typeof requestToJoinSchema>;

const requestIdSchema = idSchema("Missing request.");

// ---------------------------------------------------------------------------
// requestToJoin
// ---------------------------------------------------------------------------

export type RequestToJoinData = { requestId: string; ideaId: string };

/**
 * The rules read before the lock, with the most helpful message for each refusal. Returns the
 * team to lock; createRequestUnderLock re-checks whatever can change in between.
 */
async function checkCanRequest(
  actorId: string,
  ideaId: string,
  roleSlotId: string,
): Promise<Result<{ teamId: string }>> {
  const idea = await db.idea.findUnique({
    where: { id: ideaId },
    select: {
      ownerId: true,
      status: true,
      team: { select: { id: true, status: true, memberCount: true, _count: { select: { members: true } } } },
    },
  });
  if (!idea || !idea.team) return err("NOT_FOUND", "That idea does not exist.");
  const team = idea.team;

  if (idea.ownerId === actorId) return err("RULE_VIOLATION", "You cannot request to join your own idea.");
  const membership = await db.teamMember.findUnique({
    where: { teamId_userId: { teamId: team.id, userId: actorId } },
    select: { id: true },
  });
  if (membership) return err("RULE_VIOLATION", "You are already on this team.");

  if (idea.status !== "OPEN") return err("RULE_VIOLATION", "This idea is closed.");
  if (team.status !== "FORMING") return err("RULE_VIOLATION", "This team has already started.");

  const slot = await db.roleSlot.findUnique({
    where: { id: roleSlotId },
    select: { ideaId: true, member: { select: { id: true } } },
  });
  if (!slot || slot.ideaId !== ideaId) {
    return err("NOT_FOUND", "That role does not exist on this idea.", { roleSlotId: ["Choose one of the open roles."] });
  }

  const existing = await db.joinRequest.findUnique({
    where: { ideaId_userId: { ideaId, userId: actorId } },
    select: { id: true },
  });
  if (existing) return err("CONFLICT", MESSAGES.duplicate);

  if (slot.member) return err("CONFLICT", "That role has already been filled.");
  if (Math.max(team.memberCount, team._count.members) >= JOIN_LIMITS.maxTeamSize) {
    return err("RULE_VIOLATION", MESSAGES.teamFull);
  }
  return ok({ teamId: team.id });
}

/**
 * A gate-passing developer asks to join an idea's team for one open role.
 * Re-requesting after a decline is not allowed: one row per (idea, user), ever.
 */
export async function requestToJoin(
  actorId: string,
  input: unknown,
  deps: Deps,
): Promise<Result<RequestToJoinData>> {
  const parsed = requestToJoinSchema.safeParse(input);
  if (!parsed.success) return fromZodError(parsed.error);
  const { ideaId, roleSlotId, message } = parsed.data;

  const limited = await enforceRateLimit(RATE_LIMITS.joinRequest, actorId, deps.now());
  if (!limited.ok) return limited;

  const gate = await requireEligibleDeveloper(actorId, deps);
  if (!gate.ok) return gate;

  const allowed = await checkCanRequest(actorId, ideaId, roleSlotId);
  if (!allowed.ok) return allowed;
  const { teamId } = allowed.data;

  try {
    return await withRequestEmails(deps, (emails) =>
      db.$transaction(
        (tx) => createRequestUnderLock(tx, { teamId, ideaId, roleSlotId, actorId, message, now: deps.now(), emails }),
        TEAM_LOCK_TX_OPTIONS,
      ),
    );
  } catch (error) {
    return translateOrThrow(error);
  }
}

type NewRequest = {
  teamId: string;
  ideaId: string;
  roleSlotId: string;
  actorId: string;
  message: string | null;
  now: Date;
  emails: RequestEmailQueue;
};

/**
 * Re-checks the rules a concurrent close / start / edit / accept can change, under the Team
 * row lock those all take, then inserts. Without the lock a close or start committing between
 * the checks above and the INSERT left a PENDING request that could never be accepted.
 */
async function createRequestUnderLock(
  tx: Prisma.TransactionClient,
  args: NewRequest,
): Promise<Result<RequestToJoinData>> {
  const { teamId, ideaId, roleSlotId, actorId, message, now, emails } = args;
  const team = await lockTeam(tx, teamId);
  if (!team) return err("NOT_FOUND", "That idea does not exist.");
  const idea = await tx.idea.findUnique({ where: { id: ideaId }, select: { status: true, ownerId: true, weekendDate: true } });
  if (!idea) return err("NOT_FOUND", "That idea does not exist.");
  if (idea.status !== "OPEN") return err("RULE_VIOLATION", "This idea is closed.");
  if (team.status !== "FORMING") return err("RULE_VIOLATION", "This team has already started.");
  if (isWeekendOver(idea.weekendDate, now)) return err("WEEKEND_OVER", MISSED_MESSAGES.request);

  const slot = await tx.roleSlot.findUnique({
    where: { id: roleSlotId },
    select: { ideaId: true, member: { select: { id: true } } },
  });
  if (!slot || slot.ideaId !== ideaId) return err("NOT_FOUND", MESSAGES.gone);
  if (slot.member) return err("CONFLICT", "That role has already been filled.");
  const memberRows = await tx.teamMember.count({ where: { teamId } });
  if (Math.max(memberRows, team.memberCount) >= JOIN_LIMITS.maxTeamSize) {
    return err("RULE_VIOLATION", MESSAGES.teamFull);
  }

  const created = await tx.joinRequest.create({
    data: { ideaId, roleSlotId, userId: actorId, message, createdAt: now },
    select: { id: true },
  });
  const received: NotificationRow[] = [{ userId: idea.ownerId, type: "JOIN_REQUEST_RECEIVED", actorId, ideaId }];
  await notify(tx, received, now);
  emails.add(received);
  return ok({ requestId: created.id, ideaId });
}

// ---------------------------------------------------------------------------
// acceptRequest / declineRequest
// ---------------------------------------------------------------------------

type Tx = Prisma.TransactionClient;

/** Reads the request with the ids we need to find and lock its team. */
async function findRequestForDecision(requestId: string) {
  return db.joinRequest.findUnique({
    where: { id: requestId },
    select: { ideaId: true, idea: { select: { ownerId: true, team: { select: { id: true } } } } },
  });
}

/** The request as seen under the team lock. */
async function readRequestUnderLock(tx: Tx, requestId: string) {
  return tx.joinRequest.findUnique({
    where: { id: requestId },
    select: {
      id: true,
      status: true,
      userId: true,
      ideaId: true,
      roleSlotId: true,
      idea: { select: { ownerId: true, status: true, weekendDate: true } },
      roleSlot: { select: { ideaId: true, member: { select: { id: true } } } },
    },
  });
}

/**
 * Declines the pending requests matching `where` and tells each requester, in the caller's
 * transaction. Callers hold the Team row lock (requestToJoin takes it too), so the rows read
 * here are exactly the rows declined. The same requesters are queued for an email, sent after
 * the commit. Used by accept (competitors), closeIdea and startTeam.
 */
export async function declinePendingRequests(
  tx: Tx,
  where: Prisma.JoinRequestWhereInput,
  context: { actorId: string; ideaId: string; now: Date; emails: RequestEmailQueue },
): Promise<number> {
  const pending = await tx.joinRequest.findMany({ where: { ...where, status: "PENDING" }, select: { id: true, userId: true } });
  if (pending.length === 0) return 0;
  const declined = await tx.joinRequest.updateMany({
    where: { id: { in: pending.map((request) => request.id) }, status: "PENDING" },
    data: { status: "DECLINED", decidedAt: context.now },
  });
  if (declined.count !== pending.length) {
    throw new JoinAbort({ code: "CONFLICT", message: MESSAGES.busy });
  }
  const rows = declinedRows(pending, context);
  await notify(tx, rows, context.now);
  context.emails.add(rows);
  return declined.count;
}

export type AcceptRequestData = {
  requestId: string;
  ideaId: string;
  teamId: string;
  memberId: string;
  memberCount: number;
  teamFull: boolean;
};

/**
 * The idea owner accepts a pending request. One transaction (PLAN §6):
 * lock team → re-check everything → insert member → increment counter →
 * mark ACCEPTED → decline competitors for the slot (all pending requests when full).
 */
export async function acceptRequest(
  actorId: string,
  requestId: unknown,
  deps: Deps,
): Promise<Result<AcceptRequestData>> {
  const parsedId = requestIdSchema.safeParse(requestId);
  if (!parsedId.success) return fromZodError(parsedId.error);
  const id = parsedId.data;

  const found = await findRequestForDecision(id);
  if (!found) return err("NOT_FOUND", "That request does not exist.");
  // Fast reject before taking any lock; re-checked authoritatively under the lock.
  if (found.idea.ownerId !== actorId) return err("FORBIDDEN", "Only the idea owner can accept requests.");
  const teamId = found.idea.team?.id;
  if (!teamId) return err("NOT_FOUND", "This idea has no team.");

  try {
    return await withRequestEmails(deps, (emails) =>
      db.$transaction(
        (tx) => acceptUnderLock(tx, { actorId, requestId: id, teamId, now: deps.now(), emails }),
        TEAM_LOCK_TX_OPTIONS,
      ),
    );
  } catch (error) {
    return translateOrThrow(error);
  }
}

type LockedRequest = NonNullable<Awaited<ReturnType<typeof readRequestUnderLock>>>;

/** Why this request cannot be accepted, from the state read under the lock; null when it can. */
function acceptRefusal(
  team: LockedTeam,
  request: LockedRequest,
  context: { actorId: string; now: Date },
): Result<never> | null {
  if (request.idea.ownerId !== context.actorId) return err("FORBIDDEN", "Only the idea owner can accept requests.");
  // Closing the idea and starting the team decline pending requests, so report those
  // states first: "already started" tells the owner more than "already decided".
  if (request.idea.status !== "OPEN") return err("RULE_VIOLATION", "This idea is closed.");
  if (team.status !== "FORMING") return err("RULE_VIOLATION", "This team has already started.");
  if (isWeekendOver(request.idea.weekendDate, context.now)) return err("WEEKEND_OVER", MISSED_MESSAGES.accept);
  if (request.status !== "PENDING") {
    // A competing accept may have filled the slot and auto-declined this request a moment ago.
    const filledByOther = request.status === "DECLINED" && request.roleSlot.member !== null;
    return err("CONFLICT", filledByOther ? MESSAGES.slotFilled : "This request has already been decided.");
  }
  if (request.roleSlot.ideaId !== request.ideaId) return err("RULE_VIOLATION", "That role does not belong to this idea.");
  return null;
}

/** Why there is no place for this requester: team full, role filled or already a member; null when there is one. */
async function seatRefusal(
  tx: Tx,
  team: LockedTeam,
  request: LockedRequest,
  teamId: string,
): Promise<Result<never> | null> {
  // Count real rows as well as the counter, so a drifted counter can never let a 5th member in.
  const memberRows = await tx.teamMember.count({ where: { teamId } });
  if (Math.max(memberRows, team.memberCount) >= JOIN_LIMITS.maxTeamSize) {
    return err("RULE_VIOLATION", MESSAGES.teamFull);
  }
  if (request.roleSlot.member) return err("CONFLICT", MESSAGES.slotFilled);
  const alreadyMember = await tx.teamMember.findUnique({
    where: { teamId_userId: { teamId, userId: request.userId } },
    select: { id: true },
  });
  if (alreadyMember) return err("CONFLICT", "This developer is already on the team.");
  return null;
}

/** Adds the member, counts them and marks the request ACCEPTED. */
async function seatMember(
  tx: Tx,
  request: LockedRequest,
  { teamId, now }: { teamId: string; now: Date },
): Promise<{ memberId: string; memberCount: number }> {
  // Writes. A constraint violation here throws, Prisma rolls back, and the caller translates it.
  const member = await tx.teamMember.create({
    data: { teamId, userId: request.userId, roleSlotId: request.roleSlotId, joinedAt: now },
    select: { id: true },
  });
  const updated = await tx.team.update({
    where: { id: teamId },
    data: { memberCount: { increment: 1 } },
    select: { memberCount: true },
  });
  const marked = await tx.joinRequest.updateMany({
    where: { id: request.id, status: "PENDING" },
    data: { status: "ACCEPTED", decidedAt: now },
  });
  if (marked.count !== 1) throw new JoinAbort({ code: "CONFLICT", message: "This request has already been decided." });
  return { memberId: member.id, memberCount: updated.memberCount };
}

async function acceptUnderLock(
  tx: Tx,
  args: { actorId: string; requestId: string; teamId: string; now: Date; emails: RequestEmailQueue },
): Promise<Result<AcceptRequestData>> {
  const { actorId, requestId, teamId, now, emails } = args;

  const team = await lockTeam(tx, teamId);
  if (!team) return err("NOT_FOUND", "This idea has no team.");

  const request = await readRequestUnderLock(tx, requestId);
  if (!request) return err("NOT_FOUND", "That request does not exist.");
  const refusal = acceptRefusal(team, request, { actorId, now });
  if (refusal) return refusal;

  const noSeat = await seatRefusal(tx, team, request, teamId);
  if (noSeat) return noSeat;

  const { memberId, memberCount } = await seatMember(tx, request, { teamId, now });
  const teamFull = memberCount >= JOIN_LIMITS.maxTeamSize;
  await declinePendingRequests(
    tx,
    {
      ideaId: request.ideaId,
      status: "PENDING",
      id: { not: requestId },
      ...(teamFull ? {} : { roleSlotId: request.roleSlotId }),
    },
    { actorId, ideaId: request.ideaId, now, emails },
  );
  const accepted: NotificationRow[] = [
    { userId: request.userId, type: "JOIN_REQUEST_ACCEPTED", actorId, ideaId: request.ideaId, teamId },
  ];
  await notify(tx, accepted, now);
  emails.add(accepted);

  return ok({
    requestId,
    ideaId: request.ideaId,
    teamId,
    memberId,
    memberCount,
    teamFull,
  });
}

export type DeclineRequestData = { requestId: string; ideaId: string };

/** The idea owner declines a pending request. Takes the same team lock as accept. */
export async function declineRequest(
  actorId: string,
  requestId: unknown,
  deps: Deps,
): Promise<Result<DeclineRequestData>> {
  const parsedId = requestIdSchema.safeParse(requestId);
  if (!parsedId.success) return fromZodError(parsedId.error);
  const id = parsedId.data;

  const found = await findRequestForDecision(id);
  if (!found) return err("NOT_FOUND", "That request does not exist.");
  if (found.idea.ownerId !== actorId) return err("FORBIDDEN", "Only the idea owner can decline requests.");
  const teamId = found.idea.team?.id;
  if (!teamId) return err("NOT_FOUND", "This idea has no team.");

  try {
    return await withRequestEmails(deps, (emails) =>
      db.$transaction(
        (tx) => declineUnderLock(tx, { actorId, requestId: id, teamId, now: deps.now(), emails }),
        TEAM_LOCK_TX_OPTIONS,
      ),
    );
  } catch (error) {
    return translateOrThrow(error);
  }
}

async function declineUnderLock(
  tx: Tx,
  args: { actorId: string; requestId: string; teamId: string; now: Date; emails: RequestEmailQueue },
): Promise<Result<DeclineRequestData>> {
  const { actorId, requestId, teamId, now, emails } = args;
  const team = await lockTeam(tx, teamId);
  if (!team) return err("NOT_FOUND", "This idea has no team.");
  const request = await readRequestUnderLock(tx, requestId);
  if (!request) return err("NOT_FOUND", "That request does not exist.");
  if (request.idea.ownerId !== actorId) return err("FORBIDDEN", "Only the idea owner can decline requests.");
  if (request.status !== "PENDING") return err("CONFLICT", "This request has already been decided.");

  const marked = await tx.joinRequest.updateMany({
    where: { id: requestId, status: "PENDING" },
    data: { status: "DECLINED", decidedAt: now },
  });
  if (marked.count !== 1) throw new JoinAbort({ code: "CONFLICT", message: "This request has already been decided." });
  const declined = declinedRows([request], { actorId, ideaId: request.ideaId });
  await notify(tx, declined, now);
  emails.add(declined);
  return ok({ requestId, ideaId: request.ideaId });
}
