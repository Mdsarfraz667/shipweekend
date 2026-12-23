import { beforeEach, describe, expect, it, vi } from "vitest";
import { RATE_LIMITS } from "@/config/rate-limits";
import { nextSaturday } from "@/lib/dates";
import { db } from "@/server/db";
import { recheckGateForUser } from "@/server/gate/recheck";
import { createIdea } from "@/server/services/ideas";
import { requestToJoin } from "@/server/services/join-requests";
import { addTask, postUpdate } from "@/server/services/teams";
import { resetDb } from "../setup/reset-db";
import { addMember, createIdeaWithTeam, createUser, fakeGithub, TEST_NOW, testDeps } from "../factories";

const at = (seconds: number) => new Date(TEST_NOW.getTime() + seconds * 1000);

const idea = {
  title: "Invoice helper",
  problem: "Freelancers lose hours every month copying the same invoice by hand.",
  stack: ["typescript"],
  weekendDate: nextSaturday(TEST_NOW).toISOString().slice(0, 10),
  roles: [{ name: "Backend" }],
};

beforeEach(resetDb);

describe("posting ideas", () => {
  const { limit, windowSeconds } = RATE_LIMITS.postIdea;

  it("refuses the call after the limit, creates nothing, and leaves other users alone", async () => {
    const [ana, ben] = [await createUser(), await createUser()];
    for (let i = 0; i < limit; i++) expect(await createIdea(ana.id, idea, testDeps())).toMatchObject({ ok: true });

    const refused = await createIdea(ana.id, idea, testDeps());

    expect(refused).toMatchObject({ ok: false, error: { code: "RATE_LIMITED" }, retryAfterSeconds: windowSeconds });
    expect(await db.idea.count({ where: { ownerId: ana.id } })).toBe(limit);
    expect(await createIdea(ben.id, idea, testDeps())).toMatchObject({ ok: true });
    expect(await createIdea(ana.id, idea, testDeps({ now: at(windowSeconds) }))).toMatchObject({ ok: true });
  });

  it("a form with mistakes does not use up the budget", async () => {
    const ana = await createUser();
    for (let i = 0; i <= limit; i++) await createIdea(ana.id, { ...idea, title: "" }, testDeps());
    expect(await createIdea(ana.id, idea, testDeps())).toMatchObject({ ok: true });
  });

  it("runs before the gate asks GitHub", async () => {
    const ana = await createUser({ gate: "UNCHECKED" });
    const github = fakeGithub();
    for (let i = 0; i < limit; i++) await createIdea(ana.id, { ...idea, stack: ["go"] }, testDeps());
    await db.user.update({ where: { id: ana.id }, data: { gateStatus: "UNCHECKED" } });
    expect(await createIdea(ana.id, idea, testDeps({ github }))).toMatchObject({ error: { code: "RATE_LIMITED" } });
    expect(github.calls).toHaveLength(0);
  });

  it("refuses and creates nothing when the limiter's table is unavailable", async () => {
    const ana = await createUser();
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await db.$executeRaw`ALTER TABLE "RateLimit" RENAME TO "RateLimitGone"`;
    try {
      expect(await createIdea(ana.id, idea, testDeps())).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
      expect(await db.idea.count()).toBe(0);
      expect(log).toHaveBeenCalled();
    } finally {
      await db.$executeRaw`ALTER TABLE "RateLimitGone" RENAME TO "RateLimit"`;
      log.mockRestore();
    }
  });
});

describe("join requests", () => {
  const { limit, windowSeconds } = RATE_LIMITS.joinRequest;

  it("refuses the call after the limit, sends nothing, and leaves other users alone", async () => {
    const owner = await createUser();
    const [ana, ben] = [await createUser(), await createUser()];
    const { idea: target, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id });
    const input = { ideaId: target.id, roleSlotId: roleSlots[0]!.id };
    // Refused duplicates count too: they cost the same lookups.
    for (let i = 0; i < limit; i++) await requestToJoin(ana.id, input, testDeps());
    const { idea: other, roleSlots: otherSlots } = await createIdeaWithTeam({ ownerId: owner.id });

    const refused = await requestToJoin(ana.id, { ideaId: other.id, roleSlotId: otherSlots[0]!.id }, testDeps());

    expect(refused).toMatchObject({
      ok: false,
      error: { code: "RATE_LIMITED", message: expect.stringMatching(/Please try again in 1 hour\.$/) },
      retryAfterSeconds: windowSeconds,
    });
    expect(await db.joinRequest.count({ where: { ideaId: other.id } })).toBe(0);
    expect(await db.notification.count({ where: { ideaId: other.id } })).toBe(0);
    expect(await requestToJoin(ben.id, input, testDeps())).toMatchObject({ ok: true });
  });
});

describe("gate re-check", () => {
  const { limit } = RATE_LIMITS.gateRecheck;
  const COOLDOWN = 60;

  it("refuses the check after the limit even when the cooldown is respected", async () => {
    const [ana, ben] = [await createUser({ gate: "UNCHECKED" }), await createUser({ gate: "UNCHECKED" })];
    const github = fakeGithub();
    for (let i = 0; i < limit; i++) {
      expect(await recheckGateForUser(ana.id, testDeps({ github, now: at(i * COOLDOWN) }))).toMatchObject({ ok: true });
    }

    const refused = await recheckGateForUser(ana.id, testDeps({ github, now: at(limit * COOLDOWN) }));

    expect(refused).toMatchObject({ ok: false, error: { code: "RATE_LIMITED" } });
    expect(refused).toHaveProperty("retryAfterSeconds", RATE_LIMITS.gateRecheck.windowSeconds - limit * COOLDOWN);
    expect(github.calls).toHaveLength(limit);
    expect(await recheckGateForUser(ben.id, testDeps({ github }))).toMatchObject({ ok: true });
  });

  it("clicks refused by the cooldown do not use up the budget", async () => {
    const ana = await createUser({ gate: "UNCHECKED" });
    await recheckGateForUser(ana.id, testDeps());
    for (let i = 0; i <= limit; i++) await recheckGateForUser(ana.id, testDeps({ now: at(1) }));
    expect(await recheckGateForUser(ana.id, testDeps({ now: at(COOLDOWN) }))).toMatchObject({ ok: true });
  });

  it("parallel clicks that all pass the cooldown still stop at the limit", async () => {
    const ana = await createUser({ gate: "UNCHECKED" });
    const github = fakeGithub();
    await Promise.all(Array.from({ length: limit * 3 }, () => recheckGateForUser(ana.id, testDeps({ github }))));
    expect(github.calls.length).toBeLessThanOrEqual(limit);
  });
});

describe.each([
  {
    name: "progress updates",
    rule: RATE_LIMITS.postUpdate,
    write: (userId: string, teamId: string) => postUpdate(userId, { teamId, body: "Auth works." }, testDeps()),
    invalid: (userId: string, teamId: string) => postUpdate(userId, { teamId, body: "" }, testDeps()),
    count: (teamId: string) => db.progressUpdate.count({ where: { teamId } }),
  },
  {
    name: "team tasks",
    rule: RATE_LIMITS.addTask,
    write: (userId: string, teamId: string) => addTask(userId, { teamId, title: "Write the README" }, testDeps()),
    invalid: (userId: string, teamId: string) => addTask(userId, { teamId, title: "" }, testDeps()),
    count: (teamId: string) => db.task.count({ where: { teamId } }),
  },
])("$name", ({ rule, write, invalid, count }) => {
  async function seed() {
    const [owner, member, stranger] = [await createUser(), await createUser(), await createUser()];
    const { team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id });
    await addMember({ teamId: team.id, userId: member.id, roleSlotId: roleSlots[0]!.id });
    return { teamId: team.id, ownerId: owner.id, memberId: member.id, strangerId: stranger.id };
  }

  it("refuses the call after the limit, writes nothing, and leaves teammates alone", async () => {
    const { teamId, ownerId, memberId } = await seed();
    for (let i = 0; i < rule.limit; i++) expect(await write(memberId, teamId)).toMatchObject({ ok: true });

    const refused = await write(memberId, teamId);

    expect(refused).toMatchObject({ ok: false, error: { code: "RATE_LIMITED" }, retryAfterSeconds: rule.windowSeconds });
    expect(await count(teamId)).toBe(rule.limit);
    expect(await write(ownerId, teamId)).toMatchObject({ ok: true });
  });

  it("mistakes and refused strangers do not use up a budget", async () => {
    const { teamId, memberId, strangerId } = await seed();
    await invalid(memberId, teamId);
    expect(await write(strangerId, teamId)).toMatchObject({ ok: false });
    expect(await db.rateLimit.count()).toBe(0);
  });
});
