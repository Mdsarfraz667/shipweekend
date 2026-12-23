import "server-only";
import { z } from "zod";
import { RATE_LIMITS } from "@/config/rate-limits";
import type { Prisma } from "@/generated/prisma/client";
import { ideaInputSchema, type ParsedIdeaInput, type RoleInput } from "@/lib/ideas-schema";
import { db } from "@/server/db";
import type { Deps } from "@/server/deps";
import { withRequestEmails } from "@/server/email/request-emails";
import { requireEligibleDeveloper } from "@/server/gate/require";
import { enforceRateLimit } from "@/server/rate-limit/guard";
import { err, fromZodError, ok, type Result } from "@/server/result";
import { declinePendingRequests } from "@/server/services/join-requests";
import { lockTeam, TEAM_LOCK_TX_OPTIONS, translateOrThrow } from "@/server/services/team-lock";

type Tx = Prisma.TransactionClient;

/** The idea id arrives as a bound server-action argument: any JSON value a hand-made call sends. */
const ideaIdSchema = z.string().trim().min(1).max(64);
const IDEA_NOT_FOUND = "This idea does not exist.";
const OWNER_ONLY = "Only the owner can change this idea.";

function parseIdeaId(ideaId: unknown): string | null {
  const parsed = ideaIdSchema.safeParse(ideaId);
  return parsed.success ? parsed.data : null;
}

function parseInput(input: unknown, deps: Deps): Result<ParsedIdeaInput> {
  const parsed = ideaInputSchema(deps.now()).safeParse(input);
  return parsed.success ? ok(parsed.data) : fromZodError(parsed.error);
}

/**
 * Posts an idea (docs/PLAN.md §4). Validates, applies the rate
 * limit (D-030) and the GitHub gate, then in one
 * transaction creates Idea (OPEN) + RoleSlots + Team (FORMING, memberCount 1) + the
 * owner's TeamMember (isOwner, no slot).
 */
export async function createIdea(actorId: string, input: unknown, deps: Deps): Promise<Result<{ id: string }>> {
  const parsed = parseInput(input, deps);
  if (!parsed.ok) return parsed;

  const limited = await enforceRateLimit(RATE_LIMITS.postIdea, actorId, deps.now());
  if (!limited.ok) return limited;

  const gate = await requireEligibleDeveloper(actorId, deps);
  if (!gate.ok) return gate;

  const data = parsed.data;
  const id = await db.$transaction(async (tx) => {
    const idea = await tx.idea.create({
      data: {
        ownerId: actorId,
        title: data.title,
        problem: data.problem,
        stack: data.stack,
        weekendDate: data.weekendDate,
        status: "OPEN",
        roleSlots: { create: data.roles.map((role, position) => ({ name: role.name, position })) },
      },
      select: { id: true },
    });
    const team = await tx.team.create({ data: { ideaId: idea.id, status: "FORMING", memberCount: 1 } });
    await tx.teamMember.create({ data: { teamId: team.id, userId: actorId, isOwner: true } });
    return idea.id;
  });
  return ok({ id });
}

/** Owner check without a lock, so strangers never queue on the team row. Re-checked under the lock. */
async function requireIdeaOwner(actorId: string, ideaId: string): Promise<Result<null>> {
  const idea = await db.idea.findUnique({ where: { id: ideaId }, select: { ownerId: true } });
  if (!idea) return err("NOT_FOUND", IDEA_NOT_FOUND);
  if (idea.ownerId !== actorId) return err("FORBIDDEN", OWNER_ONLY);
  return ok(null);
}

type LockedIdea = {
  id: string;
  ownerId: string;
  status: "OPEN" | "CLOSED";
  team: { id: string; status: "FORMING" | "STARTED" | "SHIPPED" } | null;
  roleSlots: Array<{ id: string; name: string; member: { id: string } | null; _count: { joinRequests: number } }>;
};

/**
 * Loads the idea for an owner-only change, locking its Team row first so a
 * concurrent accept/start (features 6–7, which lock the same row) cannot interleave.
 * lockTeam's lock_timeout holds for the whole transaction, so the Idea row write that
 * follows fails fast too (D-028).
 */
async function loadForOwnerChange(tx: Tx, actorId: string, ideaId: string): Promise<Result<LockedIdea>> {
  // An idea's team never changes, so its id can be read before the lock.
  const team = await tx.team.findUnique({ where: { ideaId }, select: { id: true } });
  if (team) await lockTeam(tx, team.id);
  const idea = await tx.idea.findUnique({
    where: { id: ideaId },
    select: {
      id: true,
      ownerId: true,
      status: true,
      team: { select: { id: true, status: true } },
      roleSlots: {
        orderBy: { position: "asc" },
        select: { id: true, name: true, member: { select: { id: true } }, _count: { select: { joinRequests: true } } },
      },
    },
  });
  if (!idea) return err("NOT_FOUND", IDEA_NOT_FOUND);
  if (idea.ownerId !== actorId) return err("FORBIDDEN", OWNER_ONLY);
  if (idea.status !== "OPEN") return err("RULE_VIOLATION", "This idea is closed.");
  if (!idea.team || idea.team.status !== "FORMING") {
    return err("RULE_VIOLATION", "The team has already started, so the idea can no longer be changed.");
  }
  return ok(idea);
}

/**
 * Runs an owner-only change under the Team row lock; a lock wait that times out is CONFLICT
 * "try again". Anyone but the owner is refused before the lock (D-028).
 */
async function changeAsOwner(
  actorId: string,
  ideaId: string,
  change: (tx: Tx, idea: LockedIdea) => Promise<Result<{ id: string }>>,
): Promise<Result<{ id: string }>> {
  const owner = await requireIdeaOwner(actorId, ideaId);
  if (!owner.ok) return owner;

  try {
    return await db.$transaction(async (tx) => {
      const loaded = await loadForOwnerChange(tx, actorId, ideaId);
      return loaded.ok ? change(tx, loaded.data) : loaded;
    }, TEAM_LOCK_TX_OPTIONS);
  } catch (error) {
    return translateOrThrow(error);
  }
}

/** Checks the requested role list against the stored slots. */
function planRoleChanges(existing: LockedIdea["roleSlots"], roles: RoleInput[]): Result<{ removedIds: string[] }> {
  const existingIds = new Set(existing.map((slot) => slot.id));
  const unknown = roles.find((role) => role.id !== undefined && !existingIds.has(role.id));
  if (unknown) return err("VALIDATION", "A role in the form does not belong to this idea. Reload and try again.");

  const keptIds = new Set(roles.flatMap((role) => (role.id ? [role.id] : [])));
  if (keptIds.size !== roles.filter((role) => role.id).length) {
    return err("VALIDATION", "The same role appears twice. Reload and try again.");
  }
  const removed = existing.filter((slot) => !keptIds.has(slot.id));
  const blocked = removed.find((slot) => slot.member !== null || slot._count.joinRequests > 0);
  if (blocked) {
    const why = blocked.member ? "already has a member" : "has join requests";
    return err("RULE_VIOLATION", `The role "${blocked.name}" ${why}, so it cannot be removed. You can rename it instead.`);
  }
  return ok({ removedIds: removed.map((slot) => slot.id) });
}

async function writeRoleSlots(tx: Tx, ideaId: string, roles: RoleInput[], removedIds: string[]): Promise<void> {
  if (removedIds.length > 0) await tx.roleSlot.deleteMany({ where: { id: { in: removedIds }, ideaId } });
  // unique(ideaId, position) is not deferrable: park kept slots on negative positions first.
  const kept = roles.flatMap((role, position) => (role.id ? [{ id: role.id, name: role.name, position }] : []));
  for (const slot of kept) {
    await tx.roleSlot.update({ where: { id: slot.id }, data: { position: -1 - slot.position } });
  }
  for (const slot of kept) {
    await tx.roleSlot.update({ where: { id: slot.id }, data: { position: slot.position, name: slot.name } });
  }
  const added = roles.flatMap((role, position) => (role.id ? [] : [{ ideaId, name: role.name, position }]));
  if (added.length > 0) await tx.roleSlot.createMany({ data: added });
}

/**
 * Edits an idea: owner only, idea OPEN, team FORMING. Role slots can be renamed,
 * added or removed, but never a slot with a member or with join requests.
 */
export async function updateIdea(
  actorId: string,
  rawIdeaId: unknown,
  input: unknown,
  deps: Deps,
): Promise<Result<{ id: string }>> {
  const ideaId = parseIdeaId(rawIdeaId);
  if (!ideaId) return err("NOT_FOUND", IDEA_NOT_FOUND);
  const parsed = parseInput(input, deps);
  if (!parsed.ok) {
    // Permission errors win over validation errors so a stranger learns nothing about the form.
    const owner = await requireIdeaOwner(actorId, ideaId);
    return owner.ok ? parsed : owner;
  }
  const data = parsed.data;

  return changeAsOwner(actorId, ideaId, async (tx, idea) => {
    const plan = planRoleChanges(idea.roleSlots, data.roles);
    if (!plan.ok) return plan;

    await writeRoleSlots(tx, ideaId, data.roles, plan.data.removedIds);
    await tx.idea.update({
      where: { id: ideaId },
      data: { title: data.title, problem: data.problem, stack: data.stack, weekendDate: data.weekendDate },
    });
    return ok({ id: ideaId });
  });
}

/**
 * Closes an idea: owner only, team still FORMING. Closed ideas leave browse and take no requests.
 * Pending join requests are declined in the same transaction, under the Team row lock that
 * accept/decline also take, so no request is left waiting on an idea that can never accept it
 * and no accept can slip in between the close and the declines (docs/notes/11b-integration.md).
 */
export async function closeIdea(actorId: string, rawIdeaId: unknown, deps: Deps): Promise<Result<{ id: string }>> {
  const ideaId = parseIdeaId(rawIdeaId);
  if (!ideaId) return err("NOT_FOUND", IDEA_NOT_FOUND);
  return withRequestEmails(deps, (emails) =>
    changeAsOwner(actorId, ideaId, async (tx) => {
      await tx.idea.update({ where: { id: ideaId }, data: { status: "CLOSED" } });
      await declinePendingRequests(tx, { ideaId, status: "PENDING" }, { actorId, ideaId, now: deps.now(), emails });
      return ok({ id: ideaId });
    }),
  );
}
