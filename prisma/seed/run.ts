/**
 * The seed as a function: `seedDatabase(client, { now })`. Called by prisma/seed.ts
 * (`pnpm db:seed`) and by tests/integration/seed.test.ts.
 *
 * Idempotent: in one transaction it deletes every `seed-` user (and, by cascade, their
 * ideas, teams, requests, tasks, updates, demos, confirmations, notifications and repo events), then creates the
 * same rows again with the same fixed ids. Running it twice leaves the same data.
 * Rows created by real people are not touched, except that a real team which had
 * accepted a seed user loses that member (and its memberCount goes down by one).
 */
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { addUtcDays } from "@/lib/dates";
import {
  SEED_ID_PREFIX, SEED_USERNAME_PREFIX, SEED_USERS, seedTeams, seedUserId, seedUsername,
  type SeedTeam, type SeedUser,
} from "./data";
import { assertDevDatabase, assertNotProduction, type SeedEnv } from "./guard";
import { seedNotificationRows } from "./notifications";

type Tx = Prisma.TransactionClient;

const TRANSACTION_TIMEOUT_MS = 60_000;
const HOUR_MS = 60 * 60 * 1000;

export type SeedSummary = {
  database: string;
  users: { passed: string[]; failed: string[]; unchecked: string[] };
  teams: Array<{ stage: string; title: string; owner: string; members: number }>;
  counts: Record<string, number>;
};

export type SeedOptions = { now?: Date; env?: SeedEnv };

export async function seedDatabase(client: PrismaClient, options: SeedOptions = {}): Promise<SeedSummary> {
  assertNotProduction(options.env ?? process.env);
  const [{ name }] = await client.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`;
  assertDevDatabase(name);

  const now = options.now ?? new Date();
  const teams = seedTeams(now);

  await client.$transaction(
    async (tx) => {
      await removeSeedData(tx);
      for (const user of SEED_USERS) await createUser(tx, user, now);
      for (const team of teams) await createTeam(tx, team, now);
    },
    { timeout: TRANSACTION_TIMEOUT_MS, maxWait: TRANSACTION_TIMEOUT_MS },
  );

  return {
    database: name,
    users: {
      passed: usernamesWith("PASSED"),
      failed: usernamesWith("FAILED"),
      unchecked: usernamesWith("UNCHECKED"),
    },
    teams: teams.map((t) => ({
      stage: t.stage,
      title: t.title,
      owner: seedUsername(t.ownerKey),
      members: 1 + t.roles.filter((r) => r.memberKey).length,
    })),
    counts: await countSeedRows(client),
  };
}

function usernamesWith(gate: SeedUser["gate"]): string[] {
  return SEED_USERS.filter((u) => u.gate === gate).map((u) => seedUsername(u.key));
}

const seedUserFilter = {
  OR: [{ username: { startsWith: SEED_USERNAME_PREFIX } }, { id: { startsWith: SEED_ID_PREFIX } }],
} satisfies Prisma.UserWhereInput;

async function removeSeedData(tx: Tx): Promise<void> {
  const ids = (await tx.user.findMany({ where: seedUserFilter, select: { id: true } })).map((u) => u.id);
  if (ids.length === 0) return;

  // Seed users accepted into teams that real people own: remove them and keep memberCount true.
  const outside = await tx.teamMember.findMany({
    where: { userId: { in: ids }, isOwner: false, team: { idea: { ownerId: { notIn: ids } } } },
    select: { id: true, teamId: true },
  });
  for (const member of outside) {
    await tx.teamMember.delete({ where: { id: member.id } });
    await tx.team.update({ where: { id: member.teamId }, data: { memberCount: { decrement: 1 } } });
  }
  // TeamMember.roleSlotId is ON DELETE NO ACTION, so members go before their role slots.
  await tx.teamMember.deleteMany({ where: { team: { idea: { ownerId: { in: ids } } } } });
  // Ideas cascade to role slots, team, requests, tasks, updates, demo, confirmations.
  await tx.idea.deleteMany({ where: { ownerId: { in: ids } } });
  await tx.user.deleteMany({ where: { id: { in: ids } } });
}

async function createUser(tx: Tx, user: SeedUser, now: Date): Promise<void> {
  const n = user.numbers;
  await tx.user.create({
    data: {
      id: seedUserId(user.key),
      username: seedUsername(user.key),
      name: user.name,
      // Reserved test domain (RFC 6761), so the console sender has someone to "email".
      email: `${seedUsername(user.key)}@example.test`,
      bio: user.bio,
      skills: user.skills,
      experienceLevel: user.level,
      timezone: user.timezone,
      availability: user.availability,
      profileCompletedAt: addUtcDays(now, -30),
      createdAt: addUtcDays(now, -30),
      gateStatus: user.gate,
      githubCreatedAt: n ? addUtcDays(now, -n.accountAgeDays) : null,
      gateMergedPrs: n?.mergedPrs ?? null,
      gateContributions: n?.contributions ?? null,
      gateCheckedAt: n ? now : null,
      gateError: null,
    },
  });
}

async function createTeam(tx: Tx, spec: SeedTeam, now: Date): Promise<void> {
  const id = (kind: string, suffix = ""): string => `${SEED_ID_PREFIX}${kind}_${spec.key}${suffix}`;
  const user = seedUserId;
  const ideaId = id("idea");
  const teamId = id("team");
  const slotIds = spec.roles.map((_, i) => id("slot", `_${i}`));
  const filled = spec.roles.flatMap((r, i) => (r.memberKey ? [{ userKey: r.memberKey, slotId: slotIds[i] }] : []));
  const joinedAt = new Date(spec.createdAt.getTime() + HOUR_MS);
  const pendingAt = new Date(now.getTime() - HOUR_MS);

  await tx.idea.create({
    data: {
      id: ideaId,
      ownerId: user(spec.ownerKey),
      title: spec.title,
      problem: spec.problem,
      stack: spec.stack,
      weekendDate: spec.weekendDate,
      status: spec.ideaStatus,
      createdAt: spec.createdAt,
      roleSlots: { create: spec.roles.map((r, position) => ({ id: slotIds[position], name: r.name, position })) },
    },
  });
  await tx.team.create({
    data: {
      id: teamId,
      ideaId,
      status: spec.teamStatus,
      memberCount: 1 + filled.length,
      goal: spec.goal ?? null,
      repoUrl: spec.repoUrl ?? null,
      chatUrl: spec.chatUrl ?? null,
      startedAt: spec.startedAt ?? null,
      shippedAt: spec.shippedAt ?? null,
      createdAt: spec.createdAt,
    },
  });
  await tx.teamMember.createMany({
    data: [
      { teamId, userId: user(spec.ownerKey), isOwner: true, joinedAt: spec.createdAt },
      ...filled.map((f) => ({ teamId, userId: user(f.userKey), roleSlotId: f.slotId, joinedAt })),
    ],
  });
  await tx.joinRequest.createMany({
    data: [
      ...filled.map((f) => ({
        ideaId, roleSlotId: f.slotId, userId: user(f.userKey), message: "Count me in.",
        status: "ACCEPTED" as const, createdAt: spec.createdAt, decidedAt: joinedAt,
      })),
      ...(spec.pending ?? []).map((p) => ({
        ideaId, roleSlotId: slotIds[p.roleIndex], userId: user(p.userKey), message: p.message,
        status: "PENDING" as const, createdAt: pendingAt,
      })),
    ],
  });
  await tx.task.createMany({
    data: (spec.tasks ?? []).map((t) => ({
      teamId, title: t.title, done: t.done, createdById: user(spec.ownerKey),
      assigneeId: t.assigneeKey ? user(t.assigneeKey) : null,
    })),
  });
  await tx.progressUpdate.createMany({
    data: (spec.updates ?? []).map((u) => ({
      teamId, authorId: user(u.authorKey), body: u.body, createdAt: new Date(now.getTime() - u.hoursAgo * HOUR_MS),
    })),
  });
  if (spec.demo) {
    await tx.demo.create({
      data: {
        id: id("demo"), teamId, liveUrl: spec.demo.liveUrl, repoUrl: spec.demo.repoUrl,
        description: spec.demo.description, submittedById: user(spec.demo.submittedByKey),
        createdAt: spec.shippedAt ?? now,
      },
    });
  }
  await tx.participationConfirmation.createMany({
    data: (spec.confirmations ?? []).map(([confirmer, subject, tookPart]) => ({
      teamId, confirmerId: user(confirmer), subjectId: user(subject), tookPart,
    })),
  });
  await tx.notification.createMany({
    data: seedNotificationRows(spec, { ideaId, teamId, joinedAt, pendingAt, userId: user }, now),
  });
  await tx.repoEvent.createMany({
    data: (spec.repoEvents ?? []).map((e, i) => ({
      teamId,
      deliveryId: `seed-delivery-${spec.key}-${i}`,
      type: e.type,
      actorLogin: e.actorLogin,
      branch: e.branch ?? null,
      commitCount: e.commitCount ?? null,
      commitMessage: e.commitMessage ?? null,
      prNumber: e.prNumber ?? null,
      prTitle: e.prTitle ?? null,
      url: e.url ?? null,
      occurredAt: new Date(now.getTime() - e.hoursAgo * HOUR_MS),
    })),
  });
}

/** Row counts of everything the seed owns (used in the summary and by the test). */
export async function countSeedRows(client: PrismaClient): Promise<Record<string, number>> {
  const owned = { idea: { owner: seedUserFilter } } satisfies Prisma.TeamWhereInput;
  const [users, ideas, roleSlots, teams, members, joinRequests, tasks, updates, demos, confirmations, notifications, repoEvents] = await Promise.all([
    client.user.count({ where: seedUserFilter }),
    client.idea.count({ where: { owner: seedUserFilter } }),
    client.roleSlot.count({ where: { idea: { owner: seedUserFilter } } }),
    client.team.count({ where: owned }),
    client.teamMember.count({ where: { team: owned } }),
    client.joinRequest.count({ where: { idea: { owner: seedUserFilter } } }),
    client.task.count({ where: { team: owned } }),
    client.progressUpdate.count({ where: { team: owned } }),
    client.demo.count({ where: { team: owned } }),
    client.participationConfirmation.count({ where: { team: owned } }),
    client.notification.count({ where: { user: seedUserFilter } }),
    client.repoEvent.count({ where: { team: owned } }),
  ]);
  return { users, ideas, roleSlots, teams, members, joinRequests, tasks, updates, demos, confirmations, notifications, repoEvents };
}
