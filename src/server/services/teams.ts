import "server-only";
import { z } from "zod";
import { TEAM_LIMITS } from "@/config/teams";
import type { TeamStatus } from "@/generated/prisma/client";
import { db } from "@/server/db";
import type { Deps } from "@/server/deps";
import { err, fromZodError, ok, type Result } from "@/server/result";
import { lockTeam, TEAM_LOCK_TX_OPTIONS, translateJoinDbError } from "@/server/services/join-requests";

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
  team: { id: string; status: TeamStatus; goal: string | null };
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
      members: { where: { userId: actorId }, select: { isOwner: true } },
    },
  });
  if (!team) return null;
  const membership = team.members[0];
  return {
    team: { id: team.id, status: team.status, goal: team.goal },
    isMember: Boolean(membership),
    isOwner: membership?.isOwner === true,
  };
}

const TEAM_NOT_FOUND = "That team does not exist.";
const MEMBERS_ONLY = "Only members of this team can do that.";
const OWNER_ONLY = "Only the team owner can do that.";

type Gate = { ok: true; access: TeamAccess } | { ok: false; result: Result<never> };

async function requireRole(teamId: string, actorId: string, role: "member" | "owner"): Promise<Gate> {
  const access = await loadAccess(teamId, actorId);
  if (!access) return { ok: false, result: err("NOT_FOUND", TEAM_NOT_FOUND) };
  if (role === "owner" && !access.isOwner) return { ok: false, result: err("FORBIDDEN", OWNER_ONLY) };
  if (!access.isMember) return { ok: false, result: err("FORBIDDEN", MEMBERS_ONLY) };
  return { ok: true, access };
}

/** True when `userId` is a member of `teamId` (used for assignees). */
async function isTeamMember(teamId: string, userId: string): Promise<boolean> {
  const row = await db.teamMember.findUnique({ where: { teamId_userId: { teamId, userId } }, select: { id: true } });
  return row !== null;
}

const ASSIGNEE_NOT_MEMBER = "Tasks can only be assigned to members of this team.";

// ---------- services ----------

export type TeamSettings = { goal: string | null; repoUrl: string | null; chatUrl: string | null };

/** Owner only. Sets any of goal / repoUrl / chatUrl; absent fields are left unchanged. */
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

  const team = await db.team.update({
    where: { id: teamId },
    data: changes,
    select: { goal: true, repoUrl: true, chatUrl: true },
  });
  return ok(team);
}

/** Owner only. FORMING → STARTED, needs a goal; startedAt = deps.now(). */
export async function startTeam(
  actorId: string,
  input: StartTeamInput,
  deps: Deps,
): Promise<Result<{ status: TeamStatus; startedAt: Date }>> {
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
    return await db.$transaction(async (tx): Promise<Result<{ status: TeamStatus; startedAt: Date }>> => {
      const locked = await lockTeam(tx, teamId);
      if (!locked) return err("NOT_FOUND", TEAM_NOT_FOUND);
      if (locked.status !== "FORMING") return err("RULE_VIOLATION", "This team has already started.");
      const current = await tx.team.findUniqueOrThrow({ where: { id: teamId }, select: { goal: true } });
      if (!current.goal) return err("RULE_VIOLATION", "Set the team goal before starting.");

      // Still conditional (defence in depth if a future path skips the lock).
      const updated = await tx.team.updateMany({
        where: { id: teamId, status: "FORMING", goal: { not: null } },
        data: { status: "STARTED", startedAt },
      });
      if (updated.count === 0) return err("RULE_VIOLATION", "This team has already started.");
      return ok({ status: "STARTED" as const, startedAt });
    }, TEAM_LOCK_TX_OPTIONS);
  } catch (error) {
    // Lock timeout / deadlock → CONFLICT "try again"; anything else is a real bug and is re-thrown.
    const translated = translateJoinDbError(error);
    if (translated) return translated;
    throw error;
  }
}

/** Members only. The assignee (optional) must be a member of the same team. */
export async function addTask(
  actorId: string,
  input: AddTaskInput,
  deps: Deps,
): Promise<Result<{ taskId: string }>> {
  const parsed = addTaskSchema.safeParse(input);
  if (!parsed.success) return fromZodError(parsed.error);
  const { teamId, title, assigneeId } = parsed.data;

  const gate = await requireRole(teamId, actorId, "member");
  if (!gate.ok) return gate.result;
  if (assigneeId && !(await isTeamMember(teamId, assigneeId))) {
    return err("RULE_VIOLATION", ASSIGNEE_NOT_MEMBER, { assigneeId: [ASSIGNEE_NOT_MEMBER] });
  }

  const task = await db.task.create({
    data: { teamId, title, assigneeId, createdById: actorId, createdAt: deps.now() },
    select: { id: true },
  });
  return ok({ taskId: task.id });
}

/** The task, only if it belongs to `teamId` (ids from other teams are not usable). */
async function findTeamTask(teamId: string, taskId: string) {
  return db.task.findFirst({ where: { id: taskId, teamId }, select: { id: true } });
}

const TASK_NOT_FOUND = "That task does not exist on this team.";

/** Members only. Sets the task's done flag to `done`. */
export async function toggleTask(
  actorId: string,
  input: ToggleTaskInput,
  deps: Deps,
): Promise<Result<{ taskId: string; done: boolean }>> {
  void deps;
  const parsed = toggleTaskSchema.safeParse(input);
  if (!parsed.success) return fromZodError(parsed.error);
  const { teamId, taskId, done } = parsed.data;

  const gate = await requireRole(teamId, actorId, "member");
  if (!gate.ok) return gate.result;
  if (!(await findTeamTask(teamId, taskId))) return err("NOT_FOUND", TASK_NOT_FOUND);

  await db.task.updateMany({ where: { id: taskId, teamId }, data: { done } });
  return ok({ taskId, done });
}

/** Members only. assigneeId null unassigns; otherwise it must be a member of the same team. */
export async function assignTask(
  actorId: string,
  input: AssignTaskInput,
  deps: Deps,
): Promise<Result<{ taskId: string; assigneeId: string | null }>> {
  void deps;
  const parsed = assignTaskSchema.safeParse(input);
  if (!parsed.success) return fromZodError(parsed.error);
  const { teamId, taskId, assigneeId } = parsed.data;

  const gate = await requireRole(teamId, actorId, "member");
  if (!gate.ok) return gate.result;
  if (!(await findTeamTask(teamId, taskId))) return err("NOT_FOUND", TASK_NOT_FOUND);
  if (assigneeId && !(await isTeamMember(teamId, assigneeId))) {
    return err("RULE_VIOLATION", ASSIGNEE_NOT_MEMBER, { assigneeId: [ASSIGNEE_NOT_MEMBER] });
  }

  await db.task.updateMany({ where: { id: taskId, teamId }, data: { assigneeId } });
  return ok({ taskId, assigneeId });
}

/** Members only. Adds a progress update authored by the actor. */
export async function postUpdate(
  actorId: string,
  input: PostUpdateInput,
  deps: Deps,
): Promise<Result<{ updateId: string }>> {
  const parsed = postUpdateSchema.safeParse(input);
  if (!parsed.success) return fromZodError(parsed.error);
  const { teamId, body } = parsed.data;

  const gate = await requireRole(teamId, actorId, "member");
  if (!gate.ok) return gate.result;

  const update = await db.progressUpdate.create({
    data: { teamId, authorId: actorId, body, createdAt: deps.now() },
    select: { id: true },
  });
  return ok({ updateId: update.id });
}
