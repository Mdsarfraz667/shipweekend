import "server-only";
import { z } from "zod";
import { JOIN_LIMITS, JOIN_TX } from "@/config/join";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import type { Deps } from "@/server/deps";
import { requireEligibleDeveloper } from "@/server/gate/require";
import { err, fromZodError, ok, type AppError, type Result } from "@/server/result";
import { declinedRows, notify } from "@/server/services/notifications";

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
// Database error translation
// ---------------------------------------------------------------------------

/** Postgres SQLSTATE codes we expect under contention or when a constraint backstop fires. */
const PG = {
  uniqueViolation: "23505",
  foreignKeyViolation: "23503",
  checkViolation: "23514",
  serializationFailure: "40001",
  deadlockDetected: "40P01",
  lockNotAvailable: "55P03",
} as const;

/** Prisma error codes that carry the same meaning when no SQLSTATE is attached. */
const PRISMA = {
  uniqueViolation: "P2002",
  foreignKeyViolation: "P2003",
  writeConflict: "P2034",
  transactionApiError: "P2028",
} as const;

const MESSAGES = {
  duplicate: "You have already requested to join this idea.",
  slotFilled: "That role was just filled.",
  teamFull: "This team is already full.",
  busy: "Someone else is updating this team right now. Please try again.",
  gone: "That idea or role no longer exists.",
} as const;

/** The SQLSTATE the pg driver adapter attaches to Prisma errors (meta.driverAdapterError.cause.originalCode). */
function sqlState(error: Prisma.PrismaClientKnownRequestError): string | undefined {
  const meta = error.meta as { driverAdapterError?: { cause?: { originalCode?: unknown } } } | undefined;
  const code = meta?.driverAdapterError?.cause?.originalCode;
  return typeof code === "string" ? code : undefined;
}

/**
 * Turns an expected database failure into a typed Result. Returns null for anything
 * unexpected, which the caller re-throws (a real bug must not be hidden as a conflict).
 */
export function translateJoinDbError(error: unknown): Result<never> | null {
  if (error instanceof JoinAbort) return { ok: false, error: error.appError };
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return null;

  const state = sqlState(error);
  if (state === PG.uniqueViolation || error.code === PRISMA.uniqueViolation) {
    const target = JSON.stringify(error.meta ?? {});
    if (target.includes("TeamMember_roleSlotId_key")) return err("CONFLICT", MESSAGES.slotFilled);
    if (target.includes("JoinRequest_ideaId_userId_key")) return err("CONFLICT", MESSAGES.duplicate);
    return err("CONFLICT", "That change conflicts with another one. Please reload and try again.");
  }
  if (state === PG.checkViolation) return err("RULE_VIOLATION", MESSAGES.teamFull);
  if (state === PG.foreignKeyViolation || error.code === PRISMA.foreignKeyViolation) {
    return err("NOT_FOUND", MESSAGES.gone);
  }
  if (
    state === PG.lockNotAvailable ||
    state === PG.deadlockDetected ||
    state === PG.serializationFailure ||
    error.code === PRISMA.writeConflict ||
    error.code === PRISMA.transactionApiError
  ) {
    return err("CONFLICT", MESSAGES.busy);
  }
  return null;
}

/** Thrown inside a transaction to roll it back and return `appError` to the caller. */
class JoinAbort extends Error {
  constructor(readonly appError: AppError) {
    super(appError.message);
    this.name = "JoinAbort";
  }
}

function translateOrThrow(error: unknown): Result<never> {
  const translated = translateJoinDbError(error);
  if (translated) return translated;
  throw error;
}

// ---------------------------------------------------------------------------
// requestToJoin
// ---------------------------------------------------------------------------

export type RequestToJoinData = { requestId: string; ideaId: string };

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

  const gate = await requireEligibleDeveloper(actorId, deps);
  if (!gate.ok) return gate;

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

  try {
    return await db.$transaction(
      (tx) => createRequestUnderLock(tx, { teamId: team.id, ideaId, roleSlotId, actorId, message, now: deps.now() }),
      TEAM_LOCK_TX_OPTIONS,
    );
  } catch (error) {
    return translateOrThrow(error);
  }
}

/**
 * Re-checks the rules a concurrent close / start / edit / accept can change, under the Team
 * row lock those all take, then inserts. Without the lock a close or start committing between
 * the checks above and the INSERT left a PENDING request that could never be accepted.
 */
async function createRequestUnderLock(
  tx: Prisma.TransactionClient,
  args: { teamId: string; ideaId: string; roleSlotId: string; actorId: string; message: string | null; now: Date },
): Promise<Result<RequestToJoinData>> {
  const { teamId, ideaId, roleSlotId, actorId, message, now } = args;
  const team = await lockTeam(tx, teamId);
  if (!team) return err("NOT_FOUND", "That idea does not exist.");
  const idea = await tx.idea.findUnique({ where: { id: ideaId }, select: { status: true, ownerId: true } });
  if (!idea) return err("NOT_FOUND", "That idea does not exist.");
  if (idea.status !== "OPEN") return err("RULE_VIOLATION", "This idea is closed.");
  if (team.status !== "FORMING") return err("RULE_VIOLATION", "This team has already started.");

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
  await notify(tx, [{ userId: idea.ownerId, type: "JOIN_REQUEST_RECEIVED", actorId, ideaId }], now);
  return ok({ requestId: created.id, ideaId });
}

// ---------------------------------------------------------------------------
// acceptRequest / declineRequest
// ---------------------------------------------------------------------------

type Tx = Prisma.TransactionClient;

/** Transaction settings for every transaction that locks a Team row (also used by startTeam). */
export const TEAM_LOCK_TX_OPTIONS = {
  maxWait: JOIN_TX.maxWaitMs,
  timeout: JOIN_TX.timeoutMs,
  isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
} as const;

/** Reads the request with the ids we need to find and lock its team. */
async function findRequestForDecision(requestId: string) {
  return db.joinRequest.findUnique({
    where: { id: requestId },
    select: { ideaId: true, idea: { select: { ownerId: true, team: { select: { id: true } } } } },
  });
}

export type LockedTeam = { id: string; status: string; memberCount: number };

/**
 * Step 1 of PLAN §6: lock the team row. Every accept/decline for this team queues here,
 * so the reads that follow cannot be invalidated by another decision before we commit.
 * `lock_timeout` makes a stuck wait fail fast (55P03) instead of hanging.
 */
export async function lockTeam(tx: Tx, teamId: string): Promise<LockedTeam | null> {
  await tx.$queryRaw`SELECT set_config('lock_timeout', ${`${JOIN_TX.lockTimeoutMs}ms`}, true)`;
  const rows = await tx.$queryRaw<LockedTeam[]>`
    SELECT "id", "status"::text AS "status", "memberCount"
      FROM "Team"
     WHERE "id" = ${teamId}
       FOR UPDATE`;
  return rows[0] ?? null;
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
      idea: { select: { ownerId: true, status: true } },
      roleSlot: { select: { ideaId: true, member: { select: { id: true } } } },
    },
  });
}

/**
 * Declines the pending requests matching `where` and tells each requester, in the caller's
 * transaction. Callers hold the Team row lock (requestToJoin takes it too), so the rows read
 * here are exactly the rows declined. Used by accept (competitors), closeIdea and startTeam.
 */
export async function declinePendingRequests(
  tx: Tx,
  where: Prisma.JoinRequestWhereInput,
  context: { actorId: string; ideaId: string; now: Date },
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
  await notify(tx, declinedRows(pending, context), context.now);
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
    return await db.$transaction((tx) => acceptUnderLock(tx, { actorId, requestId: id, teamId, now: deps.now() }), TEAM_LOCK_TX_OPTIONS);
  } catch (error) {
    return translateOrThrow(error);
  }
}

async function acceptUnderLock(
  tx: Tx,
  args: { actorId: string; requestId: string; teamId: string; now: Date },
): Promise<Result<AcceptRequestData>> {
  const { actorId, requestId, teamId, now } = args;

  const team = await lockTeam(tx, teamId);
  if (!team) return err("NOT_FOUND", "This idea has no team.");

  const request = await readRequestUnderLock(tx, requestId);
  if (!request) return err("NOT_FOUND", "That request does not exist.");
  if (request.idea.ownerId !== actorId) return err("FORBIDDEN", "Only the idea owner can accept requests.");
  // Closing the idea and starting the team decline pending requests, so report those
  // states first: "already started" tells the owner more than "already decided".
  if (request.idea.status !== "OPEN") return err("RULE_VIOLATION", "This idea is closed.");
  if (team.status !== "FORMING") return err("RULE_VIOLATION", "This team has already started.");
  if (request.status !== "PENDING") {
    // A competing accept may have filled the slot and auto-declined this request a moment ago.
    const filledByOther = request.status === "DECLINED" && request.roleSlot.member !== null;
    return err("CONFLICT", filledByOther ? MESSAGES.slotFilled : "This request has already been decided.");
  }
  if (request.roleSlot.ideaId !== request.ideaId) return err("RULE_VIOLATION", "That role does not belong to this idea.");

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
    where: { id: requestId, status: "PENDING" },
    data: { status: "ACCEPTED", decidedAt: now },
  });
  if (marked.count !== 1) throw new JoinAbort({ code: "CONFLICT", message: "This request has already been decided." });

  const teamFull = updated.memberCount >= JOIN_LIMITS.maxTeamSize;
  await declinePendingRequests(
    tx,
    {
      ideaId: request.ideaId,
      status: "PENDING",
      id: { not: requestId },
      ...(teamFull ? {} : { roleSlotId: request.roleSlotId }),
    },
    { actorId, ideaId: request.ideaId, now },
  );
  await notify(
    tx,
    [{ userId: request.userId, type: "JOIN_REQUEST_ACCEPTED", actorId, ideaId: request.ideaId, teamId }],
    now,
  );

  return ok({
    requestId,
    ideaId: request.ideaId,
    teamId,
    memberId: member.id,
    memberCount: updated.memberCount,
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
  const now = deps.now();

  try {
    return await db.$transaction(async (tx): Promise<Result<DeclineRequestData>> => {
      const team = await lockTeam(tx, teamId);
      if (!team) return err("NOT_FOUND", "This idea has no team.");
      const request = await readRequestUnderLock(tx, id);
      if (!request) return err("NOT_FOUND", "That request does not exist.");
      if (request.idea.ownerId !== actorId) return err("FORBIDDEN", "Only the idea owner can decline requests.");
      if (request.status !== "PENDING") return err("CONFLICT", "This request has already been decided.");

      const marked = await tx.joinRequest.updateMany({
        where: { id, status: "PENDING" },
        data: { status: "DECLINED", decidedAt: now },
      });
      if (marked.count !== 1) throw new JoinAbort({ code: "CONFLICT", message: "This request has already been decided." });
      await notify(tx, declinedRows([request], { actorId, ideaId: request.ideaId }), now);
      return ok({ requestId: id, ideaId: request.ideaId });
    }, TEAM_LOCK_TX_OPTIONS);
  } catch (error) {
    return translateOrThrow(error);
  }
}
