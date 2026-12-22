import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { nextSaturday, toIsoDate } from "../../src/lib/dates";
import { uniqueUsername } from "./helpers";

/**
 * Plain-SQL seeding for the integration specs (the Prisma client cannot be
 * imported in Playwright). Every row gets a fresh id and unique names, so
 * parallel tests never collide.
 */

export type SeededUser = { id: string; username: string };

export type TeamStatus = "FORMING" | "STARTED" | "SHIPPED";

export type SeededTeam = { teamId: string; ideaId: string; title: string };

/** A Saturday whose weekend closed long ago (confirming is open, demos are closed). */
export const PAST_SATURDAY = "2026-01-10";

/** The coming Saturday: the weekend has not closed (demos editable, confirming not open yet). */
export function upcomingSaturday(): string {
  return toIsoDate(nextSaturday(new Date()));
}

const newId = (): string => `e2e_${randomUUID()}`;

/**
 * Prisma stores DateTime as UTC in "timestamp without time zone" columns. Plain
 * `now()` (and a JS Date sent through pg) would store the database session's
 * local time instead, which can sort seeded rows hours "into the future".
 */
const UTC_NOW = `(now() AT TIME ZONE 'UTC')`;

export async function seedUser(
  pool: Pool,
  options: {
    prefix?: string;
    email?: string;
    gate?: { status: "PASSED" | "FAILED"; mergedPrs: number; contributions: number };
  } = {},
): Promise<SeededUser> {
  const user = { id: newId(), username: uniqueUsername(options.prefix ?? "usr") };
  await pool.query(
    `INSERT INTO "User" (id, username, name, email, "gateStatus", "githubCreatedAt", "gateMergedPrs",
       "gateContributions", "gateCheckedAt", "createdAt", "updatedAt")
     VALUES ($1, $2, $2, $3, $4::"GateStatus",
       CASE WHEN $5 THEN ${UTC_NOW} - interval '1000 days' END, $6, $7,
       CASE WHEN $5 THEN ${UTC_NOW} END, ${UTC_NOW}, ${UTC_NOW})`,
    [
      user.id,
      user.username,
      options.email ?? null,
      options.gate?.status ?? "UNCHECKED",
      Boolean(options.gate),
      options.gate?.mergedPrs ?? null,
      options.gate?.contributions ?? null,
    ],
  );
  return user;
}

/**
 * Idea + team. The first member is the owner; every other member gets a role
 * slot. `memberCount` matches the members (CHECK 1..4).
 */
export async function seedTeam(
  pool: Pool,
  options: { members: SeededUser[]; status: TeamStatus; weekendDate: string; title?: string },
): Promise<SeededTeam> {
  const [owner, ...others] = options.members;
  if (!owner) throw new Error("seedTeam needs at least one member");
  const team = { teamId: newId(), ideaId: newId(), title: options.title ?? `Integration ${uniqueUsername("t")}` };
  const started = options.status !== "FORMING";

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO "Idea" (id, "ownerId", title, problem, stack, "weekendDate", "updatedAt")
       VALUES ($1, $2, $3, 'Seeded by the integration e2e specs.', ARRAY['typescript','postgres'], $4, ${UTC_NOW})`,
      [team.ideaId, owner.id, team.title, options.weekendDate],
    );
    await client.query(
      `INSERT INTO "Team" (id, "ideaId", goal, status, "memberCount", "startedAt", "shippedAt", "createdAt", "updatedAt")
       VALUES ($1, $2, 'ship a working demo', $3::"TeamStatus", $4, $5::date,
         CASE WHEN $6 THEN ${UTC_NOW} END, ${UTC_NOW}, ${UTC_NOW})`,
      [
        team.teamId,
        team.ideaId,
        options.status,
        options.members.length,
        started ? options.weekendDate : null,
        options.status === "SHIPPED",
      ],
    );
    await client.query(`INSERT INTO "TeamMember" (id, "teamId", "userId", "isOwner", "joinedAt") VALUES ($1, $2, $3, true, ${UTC_NOW})`, [
      newId(),
      team.teamId,
      owner.id,
    ]);
    for (const [position, member] of others.entries()) {
      const slotId = newId();
      await client.query(`INSERT INTO "RoleSlot" (id, "ideaId", name, position) VALUES ($1, $2, $3, $4)`, [
        slotId,
        team.ideaId,
        position === 0 ? "Frontend" : `Role ${position + 1}`,
        position,
      ]);
      await client.query(
        `INSERT INTO "TeamMember" (id, "teamId", "userId", "roleSlotId", "isOwner", "joinedAt")
         VALUES ($1, $2, $3, $4, false, ${UTC_NOW})`,
        [newId(), team.teamId, member.id, slotId],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  return team;
}

export async function seedDemo(pool: Pool, teamId: string, submittedById: string): Promise<string> {
  const demoId = newId();
  await pool.query(
    `INSERT INTO "Demo" (id, "teamId", "liveUrl", "repoUrl", description, "submittedById", "createdAt", "updatedAt")
     VALUES ($1, $2, 'https://live.example.com', 'https://github.com/example/weekend',
       'A seeded demo for the integration specs, long enough to pass validation.', $3, ${UTC_NOW}, ${UTC_NOW})`,
    [demoId, teamId, submittedById],
  );
  return demoId;
}

export async function seedConfirmation(
  pool: Pool,
  teamId: string,
  confirmerId: string,
  subjectId: string,
  tookPart: boolean,
): Promise<void> {
  await pool.query(
    `INSERT INTO "ParticipationConfirmation" (id, "teamId", "confirmerId", "subjectId", "tookPart", "createdAt")
     VALUES ($1, $2, $3, $4, $5, ${UTC_NOW})`,
    [newId(), teamId, confirmerId, subjectId, tookPart],
  );
}

/** Adds an open (unfilled) role slot to a seeded idea. Returns the slot id. */
export async function seedRoleSlot(pool: Pool, ideaId: string, name: string, position: number): Promise<string> {
  const slotId = newId();
  await pool.query(`INSERT INTO "RoleSlot" (id, "ideaId", name, position) VALUES ($1, $2, $3, $4)`, [
    slotId,
    ideaId,
    name,
    position,
  ]);
  return slotId;
}

/** A join request from `userId` for one role slot of a seeded idea (PENDING unless told otherwise). */
export async function seedJoinRequest(
  pool: Pool,
  options: { ideaId: string; roleSlotId: string; userId: string; message?: string },
): Promise<string> {
  const requestId = newId();
  await pool.query(
    `INSERT INTO "JoinRequest" (id, "ideaId", "roleSlotId", "userId", message, "createdAt")
     VALUES ($1, $2, $3, $4, $5, ${UTC_NOW})`,
    [requestId, options.ideaId, options.roleSlotId, options.userId, options.message ?? null],
  );
  return requestId;
}

/** A task on a seeded team, created by `createdById` (a member). */
export async function seedTask(
  pool: Pool,
  options: { teamId: string; title: string; createdById: string; assigneeId?: string; done?: boolean },
): Promise<string> {
  const taskId = newId();
  await pool.query(
    `INSERT INTO "Task" (id, "teamId", title, "assigneeId", done, "createdById", "createdAt")
     VALUES ($1, $2, $3, $4, $5, $6, ${UTC_NOW})`,
    [taskId, options.teamId, options.title, options.assigneeId ?? null, options.done ?? false, options.createdById],
  );
  return taskId;
}

export type SeededProfile = {
  skills: string[];
  level: "BEGINNER" | "INTERMEDIATE" | "ADVANCED" | "EXPERT";
  timezone: string;
};

/** Fills a seeded user's public profile and marks it completed (as onboarding does). */
export async function completeProfile(pool: Pool, userId: string, profile: SeededProfile): Promise<void> {
  await pool.query(
    `UPDATE "User" SET skills = $2, "experienceLevel" = $3::"ExperienceLevel", timezone = $4,
       availability = 'FULL_WEEKEND'::"Availability", "profileCompletedAt" = ${UTC_NOW}, "updatedAt" = ${UTC_NOW}
     WHERE id = $1`,
    [userId, profile.skills, profile.level, profile.timezone],
  );
}

/** A notification row for `userId` (F-13), unread unless `read`. Returns its id. */
export async function seedNotification(
  pool: Pool,
  options: {
    userId: string;
    type: "JOIN_REQUEST_RECEIVED" | "JOIN_REQUEST_ACCEPTED" | "JOIN_REQUEST_DECLINED" | "TEAM_STARTED" | "DEMO_SUBMITTED";
    actorId?: string | null;
    ideaId?: string | null;
    teamId?: string | null;
    read?: boolean;
  },
): Promise<string> {
  const id = newId();
  await pool.query(
    `INSERT INTO "Notification" (id, "userId", type, "actorId", "ideaId", "teamId", "createdAt", "readAt")
     VALUES ($1, $2, $3::"NotificationType", $4, $5, $6, ${UTC_NOW}, CASE WHEN $7 THEN ${UTC_NOW} END)`,
    [id, options.userId, options.type, options.actorId ?? null, options.ideaId ?? null, options.teamId ?? null, Boolean(options.read)],
  );
  return id;
}
