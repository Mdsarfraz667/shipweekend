/**
 * Test data factories: plain functions that insert rows through Prisma into the
 * real test database. Every function takes overrides and returns the created rows.
 */
import type { Prisma } from "@/generated/prisma/client";
import { nextSaturday } from "@/lib/dates";
import { testGateColumns, type StoredGateColumns } from "@/server/auth/test-login";
import { db } from "@/server/db";
import type { Deps, GithubClient, GithubStats, GithubStatsResult } from "@/server/deps";
import type { EmailMessage, EmailSender } from "@/server/email/sender";

/** Default fixed clock for tests: Wednesday 2026-01-07 12:00 UTC. */
export const TEST_NOW = new Date("2026-01-07T12:00:00.000Z");

let sequence = 0;
function nextId(): number {
  sequence += 1;
  return sequence;
}

export function fakeGithubStats(overrides: Partial<GithubStats> = {}): GithubStats {
  return {
    login: "octo-dev",
    createdAt: new Date("2021-01-01T00:00:00.000Z"),
    mergedPrs: 42,
    contributions: 900,
    ...overrides,
  };
}

/** A GitHub client that always returns `result` and records the user ids it was called with. */
export function fakeGithub(
  result: GithubStatsResult = { ok: true, stats: fakeGithubStats() },
): GithubClient & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    fetchStats: async (userId: string) => {
      calls.push(userId);
      return result;
    },
  };
}

/** An email sender that sends nothing and records every message. */
export function recordingEmail(): EmailSender & { sent: EmailMessage[] } {
  const sent: EmailMessage[] = [];
  return {
    sent,
    send: async (message: EmailMessage) => {
      sent.push(message);
    },
  };
}

/**
 * Deps with a fixed clock (TEST_NOW by default), a fake GitHub client and a recording email
 * sender (`email: null` = none configured). `defer` runs the task at once and is awaited by
 * the service, so nothing is still running when a test ends.
 */
export function testDeps(options: { now?: Date; github?: GithubClient; email?: EmailSender | null } = {}): Deps {
  const now = options.now ?? TEST_NOW;
  return {
    now: () => new Date(now),
    github: options.github ?? fakeGithub(),
    email: options.email === undefined ? recordingEmail() : options.email,
    defer: (task) => task(),
  };
}

type CreateUserOptions = Partial<Omit<Prisma.UserCreateInput, keyof StoredGateColumns>> & {
  gate?: StoredGateColumns["gateStatus"];
  /** Clock used for gate timestamps. Default TEST_NOW. */
  now?: Date;
};

/** A user with a unique username. `gate` sets the stored gate columns (default PASSED). */
export async function createUser(options: CreateUserOptions = {}) {
  const { gate = "PASSED", now = TEST_NOW, ...data } = options;
  const n = nextId();
  const username = data.username ?? `user-${n}`;
  return db.user.create({
    data: {
      name: `Test User ${n}`,
      ...data,
      username,
      ...testGateColumns(gate, now),
    },
  });
}

type CreateIdeaOptions = {
  ownerId: string;
  /** Open role names, one RoleSlot each (positions 0..n-1). Default ["Frontend", "Backend"]. */
  roles?: string[];
  weekendDate?: Date;
  status?: "OPEN" | "CLOSED";
  title?: string;
  problem?: string;
  stack?: string[];
};

/**
 * Creates an idea the way the app does: Idea + RoleSlots + Team (FORMING,
 * memberCount 1) + the owner as TeamMember #1 (isOwner, no role slot).
 */
export async function createIdeaWithTeam(options: CreateIdeaOptions) {
  const n = nextId();
  const roles = options.roles ?? ["Frontend", "Backend"];
  return db.$transaction(async (tx) => {
    const idea = await tx.idea.create({
      data: {
        ownerId: options.ownerId,
        title: options.title ?? `Idea ${n}`,
        problem: options.problem ?? "A problem worth a weekend.",
        stack: options.stack ?? ["typescript", "postgres"],
        weekendDate: options.weekendDate ?? nextSaturday(TEST_NOW),
        status: options.status ?? "OPEN",
        roleSlots: { create: roles.map((name, position) => ({ name, position })) },
      },
    });
    const roleSlots = await tx.roleSlot.findMany({ where: { ideaId: idea.id }, orderBy: { position: "asc" } });
    const team = await tx.team.create({ data: { ideaId: idea.id, memberCount: 1 } });
    const ownerMember = await tx.teamMember.create({
      data: { teamId: team.id, userId: options.ownerId, isOwner: true },
    });
    return { idea, roleSlots, team, ownerMember };
  });
}

/** Adds a member and increments Team.memberCount (the CHECK rejects a 5th member). */
export async function addMember(options: { teamId: string; userId: string; roleSlotId?: string | null }) {
  return db.$transaction(async (tx) => {
    const member = await tx.teamMember.create({
      data: { teamId: options.teamId, userId: options.userId, roleSlotId: options.roleSlotId ?? null },
    });
    await tx.team.update({ where: { id: options.teamId }, data: { memberCount: { increment: 1 } } });
    return member;
  });
}

export async function createJoinRequest(options: {
  ideaId: string;
  roleSlotId: string;
  userId: string;
  message?: string;
  status?: "PENDING" | "ACCEPTED" | "DECLINED";
  decidedAt?: Date | null;
}) {
  return db.joinRequest.create({
    data: {
      ideaId: options.ideaId,
      roleSlotId: options.roleSlotId,
      userId: options.userId,
      message: options.message ?? "I'd love to help.",
      status: options.status ?? "PENDING",
      decidedAt: options.decidedAt ?? null,
    },
  });
}

/** Sets the team STARTED with a goal (startedAt = TEST_NOW unless given). */
export async function startTeam(teamId: string, goal = "Ship a working demo by Sunday", startedAt = TEST_NOW) {
  return db.team.update({ where: { id: teamId }, data: { status: "STARTED", goal, startedAt } });
}

/** Creates the team's demo. `markShipped` also sets the team SHIPPED with shippedAt. */
export async function createDemo(options: {
  teamId: string;
  submittedById: string;
  liveUrl?: string;
  repoUrl?: string;
  description?: string;
  screenshotUrl?: string | null;
  markShipped?: boolean;
  shippedAt?: Date;
}) {
  const n = nextId();
  const demo = await db.demo.create({
    data: {
      teamId: options.teamId,
      submittedById: options.submittedById,
      liveUrl: options.liveUrl ?? `https://demo-${n}.example.com`,
      repoUrl: options.repoUrl ?? `https://github.com/example/demo-${n}`,
      description: options.description ?? "What we built this weekend.",
      screenshotUrl: options.screenshotUrl ?? null,
    },
  });
  if (options.markShipped) {
    await db.team.update({
      where: { id: options.teamId },
      data: { status: "SHIPPED", shippedAt: options.shippedAt ?? TEST_NOW },
    });
  }
  return demo;
}
