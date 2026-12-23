import { beforeEach, describe, expect, it } from "vitest";
import { assertDevDatabase, isDevDatabaseName } from "../../prisma/seed/guard";
import { countSeedRows, seedDatabase } from "../../prisma/seed/run";
import { isWeekendOver } from "@/lib/dates";
import { computeReliability } from "@/lib/reliability";
import { getReliabilityForUser } from "@/server/queries/participation";
import { db } from "@/server/db";
import { resetDb } from "../setup/reset-db";
import { createUser, testDeps } from "../factories";

const NOW = new Date("2026-03-11T10:00:00.000Z"); // a Wednesday

describe("seed", () => {
  beforeEach(resetDb);

  it("gives the same data when run twice", async () => {
    // Arrange: a real (non-seed) user must survive the seed.
    const real = await createUser({ username: "real-person" });

    // Act
    await seedDatabase(db, { now: NOW });
    const first = await countSeedRows(db);
    const firstUsers = await db.user.findMany({ orderBy: { id: "asc" }, select: { id: true, username: true, gateStatus: true } });
    await seedDatabase(db, { now: NOW });
    const second = await countSeedRows(db);
    const secondUsers = await db.user.findMany({ orderBy: { id: "asc" }, select: { id: true, username: true, gateStatus: true } });

    // Assert
    expect(second).toEqual(first);
    expect(secondUsers).toEqual(firstUsers);
    expect(first.users).toBe(11);
    expect(await db.user.findUnique({ where: { id: real.id } })).not.toBeNull();
  });

  it("creates passing, failing and unchecked users with complete profiles", async () => {
    await seedDatabase(db, { now: NOW });

    const users = await db.user.findMany({ where: { username: { startsWith: "seed-" } } });
    expect(users.filter((u) => u.gateStatus === "PASSED").length).toBeGreaterThanOrEqual(1);
    expect(users.filter((u) => u.gateStatus === "UNCHECKED").length).toBe(1);
    const failing = users.filter((u) => u.gateStatus === "FAILED");
    expect(failing.length).toBeGreaterThanOrEqual(1);
    for (const user of failing) {
      expect(user.gateMergedPrs).not.toBeNull();
      expect(user.gateContributions).not.toBeNull();
      expect(user.githubCreatedAt).not.toBeNull();
    }
    for (const user of users) {
      expect(user.profileCompletedAt).not.toBeNull();
      expect(user.skills.length).toBeGreaterThan(0);
      expect(user.timezone).not.toBeNull();
    }
  });

  it("covers every idea and team stage, with dates relative to now", async () => {
    await seedDatabase(db, { now: NOW });

    const ideas = await db.idea.findMany({
      include: { team: { include: { demo: true, _count: { select: { tasks: true, progressUpdates: true, confirmations: true } } } }, joinRequests: true },
    });
    expect(ideas.some((i) => i.status === "CLOSED")).toBe(true);
    const open = ideas.filter((i) => i.status === "OPEN" && i.team?.status === "FORMING" && i.id !== "seed_idea_missed");
    expect(open.some((i) => i.joinRequests.some((r) => r.status === "PENDING"))).toBe(true);
    expect(open.every((i) => i.weekendDate.getTime() > NOW.getTime())).toBe(true);
    expect(open.every((i) => i.weekendDate.getUTCDay() === 6)).toBe(true);
    expect(ideas.some((i) => i.team?.status === "FORMING" && i.team.goal)).toBe(true);
    // F-18: one missed idea (weekend over, never started) with a member and a pending request.
    const missed = ideas.find((i) => i.id === "seed_idea_missed");
    expect(missed).toMatchObject({ status: "OPEN", team: { status: "FORMING", memberCount: 2 } });
    expect(missed && isWeekendOver(missed.weekendDate, NOW)).toBe(true);
    expect(missed?.joinRequests.filter((r) => r.status === "PENDING")).toHaveLength(1);
    const started = ideas.find((i) => i.team?.status === "STARTED" && i.weekendDate > NOW);
    expect(started?.team?._count.tasks).toBeGreaterThan(0);
    expect(started?.team?._count.progressUpdates).toBeGreaterThan(0);
    const shipped = ideas.find((i) => i.team?.status === "SHIPPED");
    expect(shipped?.team?.demo).not.toBeNull();
    expect(ideas.some((i) => i.weekendDate < NOW && (i.team?._count.confirmations ?? 0) > 0)).toBe(true);
  });

  it("has a full team and keeps every team constraint", async () => {
    await seedDatabase(db, { now: NOW });

    const teams = await db.team.findMany({ include: { members: true } });
    expect(teams.some((t) => t.members.length === 4 && t.memberCount === 4)).toBe(true);
    for (const team of teams) {
      expect(team.memberCount).toBe(team.members.length);
      expect(team.members.filter((m) => m.isOwner)).toHaveLength(1);
    }
    const slotUse = await db.teamMember.groupBy({ by: ["roleSlotId"], where: { roleSlotId: { not: null } }, _count: true });
    expect(slotUse.every((row) => row._count === 1)).toBe(true);
    const selfVotes = await db.participationConfirmation.findMany();
    expect(selfVotes.every((c) => c.confirmerId !== c.subjectId)).toBe(true);
  });

  it("puts a shipped demo in the gallery and gives users a visible reliability score", async () => {
    await seedDatabase(db, { now: NOW });

    expect(await db.demo.count({ where: { team: { status: "SHIPPED" } } })).toBeGreaterThanOrEqual(1);
    const ana = await getReliabilityForUser("seed_user_ana", testDeps({ now: NOW }));
    expect(ana).toMatchObject({ status: "SCORED", score: 86, teamsCounted: 2 });
    const kai = await getReliabilityForUser("seed_user_kai", testDeps({ now: NOW }));
    expect(kai).toMatchObject({ status: "SCORED", score: 25 });
    expect(computeReliability({ votes: [], teams: [], now: NOW })).toEqual({ status: "NOT_ENOUGH_DATA" });
  });

  it("adds notifications that match the seeded requests, teams and demos", async () => {
    await seedDatabase(db, { now: NOW });

    // seed-ana owns the idea with 3 pending requests: 3 unread "request received", nothing else unread.
    const anaUnread = await db.notification.findMany({ where: { userId: "seed_user_ana", readAt: null } });
    expect(anaUnread).toHaveLength(3);
    expect(anaUnread.every((n) => n.type === "JOIN_REQUEST_RECEIVED")).toBe(true);

    const pending = await db.joinRequest.count({ where: { status: "PENDING" } });
    expect(await db.notification.count({ where: { type: "JOIN_REQUEST_RECEIVED" } })).toBe(pending);
    const accepted = await db.joinRequest.count({ where: { status: "ACCEPTED" } });
    expect(await db.notification.count({ where: { type: "JOIN_REQUEST_ACCEPTED" } })).toBe(accepted);
    expect(await db.notification.count({ where: { type: "DEMO_SUBMITTED" } })).toBeGreaterThan(0);
    expect(await db.notification.count({ where: { type: "TEAM_STARTED", readAt: null } })).toBeGreaterThan(0);
    // Nobody is notified about their own action, and every row points at a seeded idea.
    const all = await db.notification.findMany({ select: { userId: true, actorId: true, ideaId: true } });
    expect(all.every((n) => n.userId !== n.actorId)).toBe(true);
    expect(all.every((n) => n.ideaId?.startsWith("seed_"))).toBe(true);
    expect((await countSeedRows(db)).notifications).toBe(all.length);
  });

  it("gives the started team a few repo events that read like real webhook deliveries", async () => {
    await seedDatabase(db, { now: NOW });

    const events = await db.repoEvent.findMany({ where: { teamId: "seed_team_started" }, orderBy: { occurredAt: "asc" } });
    expect(events.length).toBeGreaterThanOrEqual(3);
    expect(events.length).toBeLessThanOrEqual(4);
    expect(events.map((e) => e.type)).toEqual(["PING", "PUSH", "PULL_REQUEST_OPENED", "PULL_REQUEST_MERGED"]);
    expect(events.every((e) => e.occurredAt.getTime() < NOW.getTime())).toBe(true);
    expect(events.every((e) => e.url === null || e.url.startsWith("https://github.com/"))).toBe(true);
    expect(await db.repoEvent.count()).toBe((await countSeedRows(db)).repoEvents);

    // Running the seed again replaces them instead of adding a second set.
    await seedDatabase(db, { now: NOW });
    expect(await db.repoEvent.count({ where: { teamId: "seed_team_started" } })).toBe(events.length);
  });

  it("refuses to run in production, before touching the database", async () => {
    await expect(seedDatabase(db, { now: NOW, env: { NODE_ENV: "production" } })).rejects.toThrow(/production/);
    expect(await db.user.count()).toBe(0);
  });

  it("only accepts database names that look like dev or test databases", () => {
    expect(isDevDatabaseName("shipweekend_dev")).toBe(true);
    expect(isDevDatabaseName("shipweekend_test_profile")).toBe(true);
    expect(isDevDatabaseName("local-shipweekend")).toBe(true);
    expect(isDevDatabaseName("shipweekend")).toBe(false);
    expect(isDevDatabaseName("shipweekend_prod")).toBe(false);
    expect(isDevDatabaseName("devops_db")).toBe(false);
    expect(() => assertDevDatabase("shipweekend")).toThrow(/Refusing to seed/);
  });
});
