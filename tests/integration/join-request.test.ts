import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { requestToJoin } from "@/server/services/join-requests";
import { resetDb } from "../setup/reset-db";
import {
  TEST_NOW,
  addMember,
  createIdeaWithTeam,
  createJoinRequest,
  createUser,
  fakeGithub,
  fakeGithubStats,
  startTeam,
  testDeps,
} from "../factories";

beforeEach(resetDb);

async function setup(roles = ["Frontend", "Backend", "Design"]) {
  const owner = await createUser();
  const requester = await createUser();
  const created = await createIdeaWithTeam({ ownerId: owner.id, roles });
  return { owner, requester, ...created };
}

async function requestCount() {
  return db.joinRequest.count();
}

/** An ERROR this old is checked again; one from the last minute is reused (D-030). */
const EARLIER = new Date(TEST_NOW.getTime() - 60_000);

describe("requestToJoin", () => {
  it("creates a PENDING request with the trimmed message", async () => {
    const { requester, idea, roleSlots } = await setup();

    const result = await requestToJoin(
      requester.id,
      { ideaId: idea.id, roleSlotId: roleSlots[1]!.id, message: "  I build APIs.  " },
      testDeps(),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const row = await db.joinRequest.findUniqueOrThrow({ where: { id: result.data.requestId } });
    expect(row).toMatchObject({
      ideaId: idea.id,
      roleSlotId: roleSlots[1]!.id,
      userId: requester.id,
      message: "I build APIs.",
      status: "PENDING",
      decidedAt: null,
      createdAt: TEST_NOW,
    });
  });

  it("accepts an empty message as no message", async () => {
    const { requester, idea, roleSlots } = await setup();
    const result = await requestToJoin(requester.id, { ideaId: idea.id, roleSlotId: roleSlots[0]!.id, message: "   " }, testDeps());
    expect(result.ok).toBe(true);
    expect((await db.joinRequest.findFirstOrThrow()).message).toBeNull();
  });

  it("rejects a message over 300 characters (VALIDATION) and writes nothing", async () => {
    const { requester, idea, roleSlots } = await setup();
    const result = await requestToJoin(
      requester.id,
      { ideaId: idea.id, roleSlotId: roleSlots[0]!.id, message: "x".repeat(301) },
      testDeps(),
    );
    expect(result).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    if (!result.ok) expect(result.error.fieldErrors?.message?.[0]).toMatch(/300/);
    expect(await requestCount()).toBe(0);
  });

  it("rejects a missing role (VALIDATION)", async () => {
    const { requester, idea } = await setup();
    const result = await requestToJoin(requester.id, { ideaId: idea.id, roleSlotId: "" }, testDeps());
    expect(result).toMatchObject({ ok: false, error: { code: "VALIDATION", fieldErrors: { roleSlotId: ["Choose a role."] } } });
  });

  it("rejects a requester who fails the gate (GATE_FAILED) and writes nothing", async () => {
    const { idea, roleSlots } = await setup();
    const failing = await createUser({ gate: "FAILED" });
    const result = await requestToJoin(failing.id, { ideaId: idea.id, roleSlotId: roleSlots[0]!.id }, testDeps());
    expect(result).toMatchObject({ ok: false, error: { code: "GATE_FAILED" } });
    expect(await requestCount()).toBe(0);
  });

  it("does not call GitHub for a fresh FAILED requester", async () => {
    const { idea, roleSlots } = await setup();
    const failing = await createUser({ gate: "FAILED" });
    const github = fakeGithub();
    const result = await requestToJoin(failing.id, { ideaId: idea.id, roleSlotId: roleSlots[0]!.id }, testDeps({ github }));
    expect(result).toMatchObject({ ok: false, error: { code: "GATE_FAILED" } });
    expect(github.calls).toEqual([]);
    expect(await requestCount()).toBe(0);
  });

  it.each(["ERROR", "UNCHECKED"] as const)(
    "rejects a %s requester when the GitHub check errors (GATE_ERROR) and writes nothing",
    async (gate) => {
      const { idea, roleSlots } = await setup();
      const user = await createUser({ gate, now: EARLIER });
      const github = fakeGithub({ ok: false, reason: "GitHub returned HTTP 502." });
      const result = await requestToJoin(user.id, { ideaId: idea.id, roleSlotId: roleSlots[0]!.id }, testDeps({ github }));
      expect(result).toMatchObject({ ok: false, error: { code: "GATE_ERROR" } });
      expect(github.calls).toEqual([user.id]);
      expect(await requestCount()).toBe(0);
      expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).gateStatus).toBe("ERROR");
    },
  );

  it.each(["ERROR", "UNCHECKED"] as const)(
    "rejects a %s requester when the GitHub client throws (GATE_ERROR) and writes nothing",
    async (gate) => {
      const { idea, roleSlots } = await setup();
      const user = await createUser({ gate, now: EARLIER });
      const calls: string[] = [];
      const github = {
        fetchStats: async (userId: string): Promise<never> => {
          calls.push(userId);
          throw new Error("boom");
        },
      };
      const result = await requestToJoin(user.id, { ideaId: idea.id, roleSlotId: roleSlots[0]!.id }, testDeps({ github }));
      expect(result).toMatchObject({ ok: false, error: { code: "GATE_ERROR" } });
      expect(calls).toEqual([user.id]);
      expect(await requestCount()).toBe(0);
    },
  );

  it("rejects an UNCHECKED requester whose GitHub stats are below the thresholds (GATE_FAILED) and writes nothing", async () => {
    const { idea, roleSlots } = await setup();
    const user = await createUser({ gate: "UNCHECKED" });
    const github = fakeGithub({ ok: true, stats: fakeGithubStats({ mergedPrs: 19, contributions: 199 }) });
    const result = await requestToJoin(user.id, { ideaId: idea.id, roleSlotId: roleSlots[0]!.id }, testDeps({ github }));
    expect(result).toMatchObject({ ok: false, error: { code: "GATE_FAILED" } });
    expect(github.calls).toEqual([user.id]);
    expect(await requestCount()).toBe(0);
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).gateStatus).toBe("FAILED");
  });

  it("creates the request for an UNCHECKED requester whose GitHub check passes (gate checked once)", async () => {
    const { idea, roleSlots } = await setup();
    const user = await createUser({ gate: "UNCHECKED" });
    const github = fakeGithub({ ok: true, stats: fakeGithubStats() });
    const result = await requestToJoin(user.id, { ideaId: idea.id, roleSlotId: roleSlots[0]!.id }, testDeps({ github }));
    expect(result.ok).toBe(true);
    expect(github.calls).toEqual([user.id]);
    const rows = await db.joinRequest.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: user.id, roleSlotId: roleSlots[0]!.id, status: "PENDING" });
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).gateStatus).toBe("PASSED");
  });

  it("rejects a duplicate request (CONFLICT), even for a different role", async () => {
    const { requester, idea, roleSlots } = await setup();
    await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[0]!.id, userId: requester.id });
    const result = await requestToJoin(requester.id, { ideaId: idea.id, roleSlotId: roleSlots[1]!.id }, testDeps());
    expect(result).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(await requestCount()).toBe(1);
  });

  it("does not allow re-requesting after a decline (CONFLICT)", async () => {
    const { requester, idea, roleSlots } = await setup();
    await createJoinRequest({
      ideaId: idea.id,
      roleSlotId: roleSlots[0]!.id,
      userId: requester.id,
      status: "DECLINED",
      decidedAt: TEST_NOW,
    });
    const result = await requestToJoin(requester.id, { ideaId: idea.id, roleSlotId: roleSlots[0]!.id }, testDeps());
    expect(result).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    const rows = await db.joinRequest.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("DECLINED");
  });

  it("returns CONFLICT (not a crash) when two identical requests race past the check", async () => {
    const { requester, idea, roleSlots } = await setup();
    const input = { ideaId: idea.id, roleSlotId: roleSlots[0]!.id };
    const results = await Promise.all(Array.from({ length: 6 }, () => requestToJoin(requester.id, input, testDeps())));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    for (const r of results.filter((r) => !r.ok)) {
      expect(r).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    }
    expect(await requestCount()).toBe(1);
  });

  it("rejects the idea owner (RULE_VIOLATION)", async () => {
    const { owner, idea, roleSlots } = await setup();
    const result = await requestToJoin(owner.id, { ideaId: idea.id, roleSlotId: roleSlots[0]!.id }, testDeps());
    expect(result).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
    expect(await requestCount()).toBe(0);
  });

  it("rejects an existing team member (RULE_VIOLATION)", async () => {
    const { requester, idea, team, roleSlots } = await setup();
    await addMember({ teamId: team.id, userId: requester.id, roleSlotId: roleSlots[0]!.id });
    const result = await requestToJoin(requester.id, { ideaId: idea.id, roleSlotId: roleSlots[1]!.id }, testDeps());
    expect(result).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
    expect(await requestCount()).toBe(0);
  });

  it("rejects a closed idea (RULE_VIOLATION)", async () => {
    const owner = await createUser();
    const requester = await createUser();
    const { idea, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id, status: "CLOSED" });
    const result = await requestToJoin(requester.id, { ideaId: idea.id, roleSlotId: roleSlots[0]!.id }, testDeps());
    expect(result).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION", message: "This idea is closed." } });
    expect(await requestCount()).toBe(0);
  });

  it("rejects a team that has started (RULE_VIOLATION)", async () => {
    const { requester, idea, team, roleSlots } = await setup();
    await startTeam(team.id);
    const result = await requestToJoin(requester.id, { ideaId: idea.id, roleSlotId: roleSlots[0]!.id }, testDeps());
    expect(result).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION", message: "This team has already started." } });
    expect(await requestCount()).toBe(0);
  });

  it("rejects a role slot from another idea (NOT_FOUND)", async () => {
    const { requester, idea } = await setup();
    const otherOwner = await createUser();
    const other = await createIdeaWithTeam({ ownerId: otherOwner.id });
    const result = await requestToJoin(requester.id, { ideaId: idea.id, roleSlotId: other.roleSlots[0]!.id }, testDeps());
    expect(result).toMatchObject({ ok: false, error: { code: "NOT_FOUND", fieldErrors: { roleSlotId: expect.any(Array) } } });
    expect(await requestCount()).toBe(0);
  });

  it("rejects a filled role slot (CONFLICT)", async () => {
    const { requester, idea, team, roleSlots } = await setup();
    const member = await createUser();
    await addMember({ teamId: team.id, userId: member.id, roleSlotId: roleSlots[0]!.id });
    const result = await requestToJoin(requester.id, { ideaId: idea.id, roleSlotId: roleSlots[0]!.id }, testDeps());
    expect(result).toMatchObject({ ok: false, error: { code: "CONFLICT", message: "That role has already been filled." } });
    expect(await requestCount()).toBe(0);
  });

  it("rejects a full team even when a slot looks free (RULE_VIOLATION)", async () => {
    const { requester, idea, team, roleSlots } = await setup();
    // Three members without slots: 4 people, every slot still "free".
    for (let i = 0; i < 3; i++) {
      const member = await createUser();
      await addMember({ teamId: team.id, userId: member.id });
    }
    const result = await requestToJoin(requester.id, { ideaId: idea.id, roleSlotId: roleSlots[0]!.id }, testDeps());
    expect(result).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION", message: "This team is already full." } });
    expect(await requestCount()).toBe(0);
  });

  it("returns NOT_FOUND for an unknown idea or role", async () => {
    const { requester, idea } = await setup();
    const unknownIdea = await requestToJoin(requester.id, { ideaId: "nope", roleSlotId: "nope" }, testDeps());
    expect(unknownIdea).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    const unknownSlot = await requestToJoin(requester.id, { ideaId: idea.id, roleSlotId: "nope" }, testDeps());
    expect(unknownSlot).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    expect(await requestCount()).toBe(0);
  });
});
