import "server-only";
import { z } from "zod";
import { RATE_LIMITS } from "@/config/rate-limits";
import { TEAM_LIMITS } from "@/config/teams";
import { isWeekendOver } from "@/lib/dates";
import { MISSED_MESSAGES } from "@/lib/missed-weekend";
import type { Prisma, TeamStatus } from "@/generated/prisma/client";
import { db } from "@/server/db";
import type { Deps } from "@/server/deps";
import { withRequestEmails, type RequestEmailQueue } from "@/server/email/request-emails";
import { enforceRateLimit } from "@/server/rate-limit/guard";
import { err, fromZodError, ok, type Result } from "@/server/result";
import { declinePendingRequests } from "@/server/services/join-requests";
import { notify } from "@/server/services/notifications";
import { lockTeam, TEAM_LOCK_TX_OPTIONS, translateOrThrow } from "@/server/services/team-lock";

/*
 * Team page services (docs/PLAN.md §4). Every function takes (actorId, input, deps),
 * validates input with Zod, reads the actor's membership from the database and
 * returns a Result. Nothing about roles is ever taken from the client.
 */

// ---------- validation ----------

const idSchema = z.string().trim().min(1, { error: "Missing id." }).max(64, { error: "Invalid id." });

/** https only, with a host; rejects http:, javascript:, data:, credentials and garbage. */
export function isSafeHttpsUrl(value: string): boolean {
  if (!/^https:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname.includes(".") && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** Optional link: empty → null (clears it); otherwise a well-formed https URL. */
const optionalHttpsUrl = z
  .string()
  .trim()
  .max(TEAM_LIMITS.urlMax, { error: `Links can be at most ${TEAM_LIMITS.urlMax} characters.` })
  .refine((value) => value === "" || isSafeHttpsUrl(value), {
    error: "Enter a full https:// link, for example https://github.com/you/project.",
  })
  .transform((value) => (value === "" ? null : value));

export const goalSchema = z
  .string()
  .trim()
  .min(TEAM_LIMITS.goalMin, { error: `The goal needs at least ${TEAM_LIMITS.goalMin} characters.` })
  .max(TEAM_LIMITS.goalMax, { error: `The goal can be at most ${TEAM_LIMITS.goalMax} characters.` });

/** Fields left out (undefined) are not changed. */
export const updateTeamSettingsSchema = z.object({
  teamId: idSchema,
  goal: goalSchema.optional(),
  repoUrl: optionalHttpsUrl.optional(),
  chatUrl: optionalHttpsUrl.optional(),
});

export const startTeamSchema = z.object({ teamId: idSchema });

const taskTitleSchema = z
  .string()
  .trim()
  .min(TEAM_LIMITS.taskTitleMin, { error: `A task needs at least ${TEAM_LIMITS.taskTitleMin} characters.` })
  .max(TEAM_LIMITS.taskTitleMax, { error: `A task can be at most ${TEAM_LIMITS.taskTitleMax} characters.` });

/** Empty string or null → unassigned. */
const assigneeSchema = z
  .union([idSchema, z.literal(""), z.null()])
  .optional()
  .transform((value) => (value ? value : null));

export const addTaskSchema = z.object({ teamId: idSchema, title: taskTitleSchema, assigneeId: assigneeSchema });
export const toggleTaskSchema = z.object({ teamId: idSchema, taskId: idSchema, done: z.boolean() });
export const assignTaskSchema = z.object({ teamId: idSchema, taskId: idSchema, assigneeId: assigneeSchema });

export const postUpdateSchema = z.object({
  teamId: idSchema,
  body: z
    .string()
    .trim()
    .min(TEAM_LIMITS.updateBodyMin, { error: "Write something before posting." })
    .max(TEAM_LIMITS.updateBodyMax, { error: `An update can be at most ${TEAM_LIMITS.updateBodyMax} characters.` }),
});

export type UpdateTeamSettingsInput = z.input<typeof updateTeamSettingsSchema>;
export type StartTeamInput = z.input<typeof startTeamSchema>;
export type AddTaskInput = z.input<typeof addTaskSchema>;
export type ToggleTaskInput = z.input<typeof toggleTaskSchema>;
export type AssignTaskInput = z.input<typeof assignTaskSchema>;
export type PostUpdateInput = z.input<typeof postUpdateSchema>;

// ---------- access ----------

type TeamAccess = {
  team: { id: string; status: TeamStatus; goal: string | null; weekendDate: Date };
  isMember: boolean;
  isOwner: boolean;
};

/** The team and the actor's role in it, read from the TeamMember table. null = no such team. */
async function loadAccess(teamId: string, actorId: string): Promise<TeamAccess | null> {
  const team = await db.team.findUnique({
    where: { id: teamId },
    select: {
      id: true,
      status: true,
      goal: true,
      idea: { select: { weekendDate: true } },
      members: { where: { userId: actorId }, select: { isOwner: true } },
    },
  });
  if (!team) return null;
  const membership = team.members[0];
  return {
    team: { id: team.id, status: team.status, goal: team.goal, weekendDate: team.idea.weekendDate },
    isMember: Boolean(membership),
    isOwner: membership?.isOwner === true,
  };
}

const TEAM_NOT_FOUND = "That team does not exist.";
const MEMBERS_ONLY = "Only members of this team can do that.";
const OWNER_ONLY = "Only the team owner can do that.";
export const WEEKEND_OVER = "The weekend is over, so tasks and updates can no longer be changed.";
export const GOAL_LOCKED = "The goal is locked once the team has started.";

type Gate = { ok: true; access: TeamAccess } | { ok: false; result: Result<never> };

/** The actor's role comes from the TeamMember table, never from the client. */
export async function requireRole(teamId: string, actorId: string, role: "member" | "owner"): Promise<Gate> {
  const access = await loadAccess(teamId, actorId);
  if (!access) return { ok: false, result: err("NOT_FOUND", TEAM_NOT_FOUND) };
  if (role === "owner" && !access.isOwner) return { ok: false, result: err("FORBIDDEN", OWNER_ONLY) };
  if (!access.isMember) return { ok: false, result: err("FORBIDDEN", MEMBERS_ONLY) };
  return { ok: true, access };
}

/**
 * Member of a team whose weekend is still running (until Monday 00:00 UTC). Used by
 * every task and update write: after the weekend the team's record is read-only.
 */
async function requireActiveMember(teamId: string, actorId: string, now: Date): Promise<Gate> {
  const gate = await requireRole(teamId, actorId, "member");
  if (!gate.ok) return gate;
  if (isWeekendOver(gate.access.team.weekendDate, now)) {
    return { ok: false, result: err("RULE_VIOLATION", WEEKEND_OVER) };
  }
  return gate;
}

/** True when `userId` is a member of `teamId` (used for assignees). */
async function isTeamMember(teamId: string, userId: string): Promise<boolean> {
  const row = await db.teamMember.findUnique({ where: { teamId_userId: { teamId, userId } }, select: { id: true } });
  return row !== null;
}

const ASSIGNEE_NOT_MEMBER = "Tasks can only be assigned to members of this team.";

// ---------- services ----------

export type TeamSettings = { goal: string | null; repoUrl: string | null; chatUrl: string | null };

/**
 * Owner only. Sets any of goal / repoUrl / chatUrl; absent fields are left unchanged.
 * The goal can change only while the team is FORMING (starting locks in the plan);
 * the links stay editable for good.
 */
export async function updateTeamSettings(
  actorId: string,
  input: UpdateTeamSettingsInput,
  deps: Deps,
): Promise<Result<TeamSettings>> {
  void deps;
  const parsed = updateTeamSettingsSchema.safeParse(input);
  if (!parsed.success) return fromZodError(parsed.error);
  const { teamId, ...changes } = parsed.data;

  const gate = await requireRole(teamId, actorId, "owner");
  if (!gate.ok) return gate.result;
  const goalLocked = err("RULE_VIOLATION", GOAL_LOCKED, { goal: [GOAL_LOCKED] });
  if (changes.goal !== undefined && gate.access.team.status !== "FORMING") return goalLocked;

  // With a goal change, the write is conditional on FORMING so a start that lands in
  // between cannot be followed by a goal edit. The row lock is taken first only for its
  // lock timeout (D-028): the UPDATE alone would wait behind a stuck transaction for good.
  try {
    return await db.$transaction(async (tx): Promise<Result<TeamSettings>> => {
      await lockTeam(tx, teamId);
      const updated = await tx.team.updateMany({
        where: { id: teamId, ...(changes.goal !== undefined ? { status: "FORMING" as const } : {}) },
        data: changes,
      });
      if (updated.count === 0) return goalLocked;
      const team = await tx.team.findUniqueOrThrow({
        where: { id: teamId },
        select: { goal: true, repoUrl: true, chatUrl: true },
      });
      return ok(team);
    }, TEAM_LOCK_TX_OPTIONS);
  } catch (error) {
    return translateOrThrow(error);
  }
}

type StartedTeam = { status: TeamStatus; startedAt: Date };

/** Owner only. FORMING → STARTED, needs a goal and a weekend that is not over; startedAt = deps.now(). */
export async function startTeam(actorId: string, input: StartTeamInput, deps: Deps): Promise<Result<StartedTeam>> {
  const parsed = startTeamSchema.safeParse(input);
  if (!parsed.success) return fromZodError(parsed.error);
  const { teamId } = parsed.data;

  // Owner check outside the lock, so strangers never queue on the team row.
  const gate = await requireRole(teamId, actorId, "owner");
  if (!gate.ok) return gate.result;
  const startedAt = deps.now();

  // Take the same Team row lock as acceptRequest/declineRequest (docs/notes/06-join.md),
  // then re-read status and goal under it: start and accept run one after the other.
  try {
    return await withRequestEmails(deps, (emails) =>
      db.$transaction((tx) => startUnderLock(tx, { teamId, actorId, startedAt, emails }), TEAM_LOCK_TX_OPTIONS),
    );
  } catch (error) {
    // Lock timeout / deadlock → CONFLICT "try again"; anything else is a real bug and is re-thrown.
    return translateOrThrow(error);
  }
}

async function startUnderLock(
  tx: Prisma.TransactionClient,
  args: { teamId: string; actorId: string; startedAt: Date; emails: RequestEmailQueue },
): Promise<Result<StartedTeam>> {
  const { teamId, actorId, startedAt, emails } = args;
  const locked = await lockTeam(tx, teamId);
  if (!locked) return err("NOT_FOUND", TEAM_NOT_FOUND);
  if (locked.status !== "FORMING") return err("RULE_VIOLATION", "This team has already started.");
  const current = await tx.team.findUniqueOrThrow({
    where: { id: teamId },
    select: { goal: true, ideaId: true, idea: { select: { weekendDate: true } } },
  });
  if (isWeekendOver(current.idea.weekendDate, startedAt)) return err("WEEKEND_OVER", MISSED_MESSAGES.start);
  if (!current.goal) return err("RULE_VIOLATION", "Set the team goal before starting.");

  // Still conditional (defence in depth if a future path skips the lock).
  const updated = await tx.team.updateMany({
    where: { id: teamId, status: "FORMING", goal: { not: null } },
    data: { status: "STARTED", startedAt },
  });
  if (updated.count === 0) return err("RULE_VIOLATION", "This team has already started.");
  // A started team takes no new members (acceptRequest refuses), so decline whatever is
  // still pending instead of leaving requesters waiting on a decision that cannot come.
  const { ideaId } = current;
  await declinePendingRequests(tx, { ideaId, status: "PENDING" }, { actorId, ideaId, now: startedAt, emails });
  const members = await tx.teamMember.findMany({ where: { teamId }, select: { userId: true } });
  await notify(
    tx,
    members.map((member) => ({ userId: member.userId, type: "TEAM_STARTED" as const, actorId, ideaId, teamId })),
    startedAt,
  );
  return ok({ status: "STARTED" as const, startedAt });
}

/** Members only, until the weekend is over. The assignee (optional) must be a member of the same team. */
export async function addTask(
  actorId: string,
  input: AddTaskInput,
  deps: Deps,
): Promise<Result<{ taskId: string }>> {
  const parsed = addTaskSchema.safeParse(input);
  if (!parsed.success) return fromZodError(parsed.error);
  const { teamId, title, assigneeId } = parsed.data;

  const gate = await requireActiveMember(teamId, actorId, deps.now());
  if (!gate.ok) return gate.result;
  if (assigneeId && !(await isTeamMember(teamId, assigneeId))) {
    return err("RULE_VIOLATION", ASSIGNEE_NOT_MEMBER, { assigneeId: [ASSIGNEE_NOT_MEMBER] });
  }

  const limited = await enforceRateLimit(RATE_LIMITS.addTask, actorId, deps.now());
  if (!limited.ok) return limited;

  try {
    const task = await db.task.create({
      data: { teamId, title, assigneeId, createdById: actorId, createdAt: deps.now() },
      select: { id: true },
    });
    return ok({ taskId: task.id });
  } catch (error) {
    return translateOrThrow(error);
  }
}

/** The task, only if it belongs to `teamId` (ids from other teams are not usable). */
async function findTeamTask(teamId: string, taskId: string) {
  return db.task.findFirst({ where: { id: taskId, teamId }, select: { id: true } });
}

const TASK_NOT_FOUND = "That task does not exist on this team.";

/** Members only, until the weekend is over. Sets the task's done flag to `done`. */
export async function toggleTask(
  actorId: string,
  input: ToggleTaskInput,
  deps: Deps,
): Promise<Result<{ taskId: string; done: boolean }>> {
  const parsed = toggleTaskSchema.safeParse(input);
  if (!parsed.success) return fromZodError(parsed.error);
  const { teamId, taskId, done } = parsed.data;

  const gate = await requireActiveMember(teamId, actorId, deps.now());
  if (!gate.ok) return gate.result;
  if (!(await findTeamTask(teamId, taskId))) return err("NOT_FOUND", TASK_NOT_FOUND);

  try {
    await db.task.updateMany({ where: { id: taskId, teamId }, data: { done } });
    return ok({ taskId, done });
  } catch (error) {
    return translateOrThrow(error);
  }
}

/**
 * Members only, until the weekend is over. assigneeId null unassigns; otherwise it
 * must be a member of the same team.
 */
export async function assignTask(
  actorId: string,
  input: AssignTaskInput,
  deps: Deps,
): Promise<Result<{ taskId: string; assigneeId: string | null }>> {
  const parsed = assignTaskSchema.safeParse(input);
  if (!parsed.success) return fromZodError(parsed.error);
  const { teamId, taskId, assigneeId } = parsed.data;

  const gate = await requireActiveMember(teamId, actorId, deps.now());
  if (!gate.ok) return gate.result;
  if (!(await findTeamTask(teamId, taskId))) return err("NOT_FOUND", TASK_NOT_FOUND);
  if (assigneeId && !(await isTeamMember(teamId, assigneeId))) {
    return err("RULE_VIOLATION", ASSIGNEE_NOT_MEMBER, { assigneeId: [ASSIGNEE_NOT_MEMBER] });
  }

  try {
    await db.task.updateMany({ where: { id: taskId, teamId }, data: { assigneeId } });
    return ok({ taskId, assigneeId });
  } catch (error) {
    return translateOrThrow(error);
  }
}

/** Members only, until the weekend is over. Adds a progress update authored by the actor. */
export async function postUpdate(
  actorId: string,
  input: PostUpdateInput,
  deps: Deps,
): Promise<Result<{ updateId: string }>> {
  const parsed = postUpdateSchema.safeParse(input);
  if (!parsed.success) return fromZodError(parsed.error);
  const { teamId, body } = parsed.data;

  const gate = await requireActiveMember(teamId, actorId, deps.now());
  if (!gate.ok) return gate.result;

  const limited = await enforceRateLimit(RATE_LIMITS.postUpdate, actorId, deps.now());
  if (!limited.ok) return limited;

  try {
    const update = await db.progressUpdate.create({
      data: { teamId, authorId: actorId, body, createdAt: deps.now() },
      select: { id: true },
    });
    return ok({ updateId: update.id });
  } catch (error) {
    return translateOrThrow(error);
  }
}
