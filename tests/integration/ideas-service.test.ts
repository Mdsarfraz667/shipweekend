import { beforeEach, describe, expect, it } from "vitest";
import type { IdeaInput } from "@/lib/ideas-schema";
import { db } from "@/server/db";
import type { Result } from "@/server/result";
import { closeIdea, createIdea, updateIdea } from "@/server/services/ideas";
import { acceptRequest } from "@/server/services/join-requests";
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

// TEST_NOW is Wednesday 2026-01-07; the next Saturday is 2026-01-10.
const NEXT_SATURDAY = "2026-01-10";

function validInput(overrides: Partial<IdeaInput> = {}): IdeaInput {
  return {
    title: "Recipe swap app",
    problem: "Home cooks have no easy way to trade weekly meal plans with neighbours.",
    stack: ["TypeScript", " postgres ", "typescript"],
    weekendDate: NEXT_SATURDAY,
    roles: [{ name: "Frontend" }, { name: "Backend" }],
    ...overrides,
  };
}

async function countRows() {
  const [ideas, slots, teams, members] = await Promise.all([
    db.idea.count(),
    db.roleSlot.count(),
    db.team.count(),
    db.teamMember.count(),
  ]);
  return { ideas, slots, teams, members };
}

const NO_ROWS = { ideas: 0, slots: 0, teams: 0, members: 0 };

/** An ERROR this old is checked again; one from the last minute is reused (D-030). */
const EARLIER = new Date(TEST_NOW.getTime() - 60_000);

describe("createIdea", () => {
  it("creates idea, slots, team (memberCount 1) and owner member for a passing user", async () => {
    const owner = await createUser({ gate: "PASSED" });

    const result = await createIdea(owner.id, validInput(), testDeps());

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const idea = await db.idea.findUniqueOrThrow({
      where: { id: result.data.id },
      include: { roleSlots: { orderBy: { position: "asc" } }, team: { include: { members: true } } },
    });
    expect(idea).toMatchObject({ ownerId: owner.id, status: "OPEN", title: "Recipe swap app" });
    expect(idea.stack).toEqual(["typescript", "postgres"]);
    expect(idea.weekendDate.toISOString()).toBe("2026-01-10T00:00:00.000Z");
    expect(idea.roleSlots.map((s) => [s.name, s.position])).toEqual([
      ["Frontend", 0],
      ["Backend", 1],
    ]);
    expect(idea.team).toMatchObject({ status: "FORMING", memberCount: 1 });
    expect(idea.team?.members).toEqual([
      expect.objectContaining({ userId: owner.id, isOwner: true, roleSlotId: null }),
    ]);
  });

  it("refuses a user with a fresh FAILED gate (GATE_FAILED) without calling GitHub, and writes nothing", async () => {
    const user = await createUser({ gate: "FAILED" });
    const github = fakeGithub();

    const result = await createIdea(user.id, validInput(), testDeps({ github }));

    expect(result).toMatchObject({ ok: false, error: { code: "GATE_FAILED" } });
    expect(github.calls).toEqual([]);
    expect(await countRows()).toEqual(NO_ROWS);
  });

  it.each(["ERROR", "UNCHECKED"] as const)(
    "gate %s + GitHub erroring → GATE_ERROR after one check, nothing written",
    async (gate) => {
      const user = await createUser({ gate, now: EARLIER });
      const github = fakeGithub({ ok: false, reason: "GitHub returned HTTP 503." });

      const result = await createIdea(user.id, validInput(), testDeps({ github }));

      expect(result).toMatchObject({ ok: false, error: { code: "GATE_ERROR" } });
      expect(github.calls).toEqual([user.id]);
      expect(await countRows()).toEqual(NO_ROWS);
      const stored = await db.user.findUniqueOrThrow({ where: { id: user.id }, select: { gateStatus: true } });
      expect(stored.gateStatus).toBe("ERROR");
    },
  );

  it.each(["ERROR", "UNCHECKED"] as const)(
    "gate %s + GitHub stats below the thresholds → GATE_FAILED, nothing written",
    async (gate) => {
      const user = await createUser({ gate, now: EARLIER });
      const github = fakeGithub({ ok: true, stats: fakeGithubStats({ mergedPrs: 3, contributions: 40 }) });

      const result = await createIdea(user.id, validInput(), testDeps({ github }));

      expect(result).toMatchObject({ ok: false, error: { code: "GATE_FAILED" } });
      expect(github.calls).toEqual([user.id]);
      expect(await countRows()).toEqual(NO_ROWS);
      const stored = await db.user.findUniqueOrThrow({ where: { id: user.id }, select: { gateStatus: true } });
      expect(stored.gateStatus).toBe("FAILED");
    },
  );

  it.each(["ERROR", "UNCHECKED"] as const)("gate %s + passing GitHub stats → idea created", async (gate) => {
    const user = await createUser({ gate, now: EARLIER });
    const github = fakeGithub({ ok: true, stats: fakeGithubStats() });

    const result = await createIdea(user.id, validInput(), testDeps({ github }));

    expect(result.ok).toBe(true);
    expect(github.calls).toEqual([user.id]);
    expect(await countRows()).toEqual({ ideas: 1, slots: 2, teams: 1, members: 1 });
  });

  it("re-checks a stale PASSED gate and refuses when GitHub now reports failing stats", async () => {
    const user = await createUser({ gate: "PASSED", now: new Date(TEST_NOW.getTime() - 25 * 60 * 60 * 1000) });
    const github = fakeGithub({ ok: true, stats: fakeGithubStats({ mergedPrs: 0 }) });

    const result = await createIdea(user.id, validInput(), testDeps({ github }));

    expect(result).toMatchObject({ ok: false, error: { code: "GATE_FAILED" } });
    expect(github.calls).toEqual([user.id]);
    expect(await countRows()).toEqual(NO_ROWS);
  });

  it("does not call GitHub when the input is invalid", async () => {
    const user = await createUser({ gate: "UNCHECKED" });
    const github = fakeGithub();

    const result = await createIdea(user.id, validInput({ title: "" }), testDeps({ github }));

    expect(result).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(github.calls).toEqual([]);
  });

  it.each([
    ["a past Saturday", "2026-01-03", TEST_NOW],
    ["today, even though it is a Saturday", "2026-01-10", new Date("2026-01-10T08:00:00.000Z")],
    ["a non-Saturday", "2026-01-11", TEST_NOW],
    ["more than six months ahead", "2026-07-11", TEST_NOW],
    ["an invalid date", "2026-02-30", TEST_NOW],
  ])("rejects %s", async (_label, weekendDate, now) => {
    const owner = await createUser({ now });

    const result = await createIdea(owner.id, validInput({ weekendDate }), testDeps({ now }));

    expect(result).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    if (!result.ok) expect(result.error.fieldErrors?.weekendDate).toBeDefined();
    expect((await countRows()).ideas).toBe(0);
  });

  it.each([
    ["no roles", []],
    ["only empty role rows", [{ name: "  " }]],
    ["four roles", [{ name: "One" }, { name: "Two" }, { name: "Three" }, { name: "Four" }]],
    ["duplicate names (case-insensitive)", [{ name: "Frontend" }, { name: "frontend " }]],
    ["a one-character role", [{ name: "X" }]],
    ["a 41-character role", [{ name: "R".repeat(41) }]],
  ])("rejects %s", async (_label, roles) => {
    const owner = await createUser();

    const result = await createIdea(owner.id, validInput({ roles }), testDeps());

    expect(result).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect((await countRows()).ideas).toBe(0);
  });

  it.each([
    ["title too short", { title: "abcd" }, "title"],
    ["title too long", { title: "t".repeat(81) }, "title"],
    ["problem too short", { problem: "too short problem" }, "problem"],
    ["problem too long", { problem: "p".repeat(1001) }, "problem"],
    ["no stack", { stack: [" ", ""] }, "stack"],
    ["nine stack tags", { stack: ["a", "b", "c", "d", "e", "f", "g", "h", "i"] }, "stack"],
    ["a 31-character tag", { stack: ["x".repeat(31)] }, "stack.0"],
    ["a tag with odd characters", { stack: ["<script>"] }, "stack.0"],
  ] as const)("rejects %s", async (_label, overrides, field) => {
    const owner = await createUser();

    const result = await createIdea(owner.id, validInput(overrides as Partial<IdeaInput>), testDeps());

    expect(result).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    if (!result.ok) expect(result.error.fieldErrors?.[field]).toBeDefined();
  });

  it("accepts boundary lengths and three roles", async () => {
    const owner = await createUser();
    const input = validInput({
      title: "t".repeat(80),
      problem: "p".repeat(20),
      roles: [{ name: "ab" }, { name: "r".repeat(40) }, { name: "QA" }],
      stack: ["a", "b", "c", "d", "e", "f", "g", "h"],
    });

    expect((await createIdea(owner.id, input, testDeps())).ok).toBe(true);
  });

  it("rejects non-object input without throwing", async () => {
    const owner = await createUser();
    expect(await createIdea(owner.id, null, testDeps())).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
  });
});

describe("updateIdea", () => {
  it("lets the owner rename, add and remove free slots and edit fields", async () => {
    const owner = await createUser();
    const { idea, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id, roles: ["Frontend", "Backend"] });

    const result = await updateIdea(
      owner.id,
      idea.id,
      validInput({
        title: "Renamed idea",
        roles: [{ id: roleSlots[1].id, name: "API" }, { name: "Designer" }],
        weekendDate: "2026-01-17",
      }),
      testDeps(),
    );

    expect(result).toEqual({ ok: true, data: { id: idea.id } });
    const after = await db.idea.findUniqueOrThrow({
      where: { id: idea.id },
      include: { roleSlots: { orderBy: { position: "asc" } } },
    });
    expect(after.title).toBe("Renamed idea");
    expect(after.weekendDate.toISOString().slice(0, 10)).toBe("2026-01-17");
    expect(after.roleSlots.map((s) => [s.id === roleSlots[1].id, s.name, s.position])).toEqual([
      [true, "API", 0],
      [false, "Designer", 1],
    ]);
  });

  it("returns FORBIDDEN for another passing user and leaves the row unchanged", async () => {
    const owner = await createUser();
    const other = await createUser({ gate: "PASSED" });
    const { idea } = await createIdeaWithTeam({ ownerId: owner.id, title: "Original" });

    const result = await updateIdea(other.id, idea.id, validInput({ title: "Hijacked" }), testDeps());

    expect(result).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    expect((await db.idea.findUniqueOrThrow({ where: { id: idea.id } })).title).toBe("Original");
  });

  it("returns FORBIDDEN (not field errors) to a non-owner who sends invalid input", async () => {
    const owner = await createUser();
    const other = await createUser();
    const { idea } = await createIdeaWithTeam({ ownerId: owner.id });

    const result = await updateIdea(other.id, idea.id, { title: "" }, testDeps());

    expect(result).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
  });

  it("returns NOT_FOUND for an unknown id", async () => {
    const owner = await createUser();
    expect(await updateIdea(owner.id, "does-not-exist", validInput(), testDeps())).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
  });

  it("refuses once the team has STARTED", async () => {
    const owner = await createUser();
    const { idea, team } = await createIdeaWithTeam({ ownerId: owner.id });
    await startTeam(team.id);

    const result = await updateIdea(owner.id, idea.id, validInput(), testDeps());

    expect(result).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
  });

  it("refuses to edit a closed idea", async () => {
    const owner = await createUser();
    const { idea } = await createIdeaWithTeam({ ownerId: owner.id, status: "CLOSED" });

    expect(await updateIdea(owner.id, idea.id, validInput(), testDeps())).toMatchObject({
      ok: false,
      error: { code: "RULE_VIOLATION" },
    });
  });

  it("cannot remove a slot that has a member, but can rename it", async () => {
    const owner = await createUser();
    const member = await createUser();
    const { idea, team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id, roles: ["Frontend", "Backend"] });
    await addMember({ teamId: team.id, userId: member.id, roleSlotId: roleSlots[0].id });

    const removed = await updateIdea(owner.id, idea.id, validInput({ roles: [{ id: roleSlots[1].id, name: "Backend" }] }), testDeps());
    expect(removed).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION", message: expect.stringContaining("Frontend") } });
    expect(await db.roleSlot.count({ where: { ideaId: idea.id } })).toBe(2);

    const renamed = await updateIdea(
      owner.id,
      idea.id,
      validInput({ roles: [{ id: roleSlots[0].id, name: "Web UI" }, { id: roleSlots[1].id, name: "Backend" }] }),
      testDeps(),
    );
    expect(renamed.ok).toBe(true);
  });

  it("cannot remove a slot that has join requests", async () => {
    const owner = await createUser();
    const requester = await createUser();
    const { idea, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id, roles: ["Frontend", "Backend"] });
    await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[1].id, userId: requester.id });

    const result = await updateIdea(owner.id, idea.id, validInput({ roles: [{ id: roleSlots[0].id, name: "Frontend" }] }), testDeps());

    expect(result).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION", message: expect.stringContaining("join requests") } });
  });

  it("rejects a role id from another idea", async () => {
    const owner = await createUser();
    const { idea } = await createIdeaWithTeam({ ownerId: owner.id });
    const { roleSlots: foreign } = await createIdeaWithTeam({ ownerId: owner.id });

    const result = await updateIdea(owner.id, idea.id, validInput({ roles: [{ id: foreign[0].id, name: "Stolen" }] }), testDeps());

    expect(result).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
  });

  it("validates input like createIdea (more than 3 roles)", async () => {
    const owner = await createUser();
    const { idea } = await createIdeaWithTeam({ ownerId: owner.id });
    const roles = [{ name: "One" }, { name: "Two" }, { name: "Three" }, { name: "Four" }];

    expect(await updateIdea(owner.id, idea.id, validInput({ roles }), testDeps())).toMatchObject({
      ok: false,
      error: { code: "VALIDATION" },
    });
  });
});

describe("closeIdea", () => {
  it("sets the idea CLOSED for the owner", async () => {
    const owner = await createUser();
    const { idea } = await createIdeaWithTeam({ ownerId: owner.id });

    expect(await closeIdea(owner.id, idea.id, testDeps())).toEqual({ ok: true, data: { id: idea.id } });
    expect((await db.idea.findUniqueOrThrow({ where: { id: idea.id } })).status).toBe("CLOSED");
  });

  it("returns FORBIDDEN for a non-owner and keeps the idea OPEN", async () => {
    const owner = await createUser();
    const other = await createUser();
    const { idea } = await createIdeaWithTeam({ ownerId: owner.id });

    expect(await closeIdea(other.id, idea.id, testDeps())).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    expect((await db.idea.findUniqueOrThrow({ where: { id: idea.id } })).status).toBe("OPEN");
  });

  it("refuses once the team has STARTED", async () => {
    const owner = await createUser();
    const { idea, team } = await createIdeaWithTeam({ ownerId: owner.id });
    await startTeam(team.id);

    expect(await closeIdea(owner.id, idea.id, testDeps())).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
    expect((await db.idea.findUniqueOrThrow({ where: { id: idea.id } })).status).toBe("OPEN");
  });

  it("returns NOT_FOUND for an unknown id and RULE_VIOLATION when already closed", async () => {
    const owner = await createUser();
    const { idea } = await createIdeaWithTeam({ ownerId: owner.id, status: "CLOSED" });

    expect(await closeIdea(owner.id, "nope", testDeps())).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    expect(await closeIdea(owner.id, idea.id, testDeps())).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
  });
});

describe("closeIdea and pending join requests (docs/notes/11b-integration.md)", () => {
  async function ideaWithRequests() {
    const owner = await createUser();
    const { idea, roleSlots, team } = await createIdeaWithTeam({ ownerId: owner.id });
    const [ana, ben, cara, dan] = [await createUser(), await createUser(), await createUser(), await createUser()];
    const earlier = new Date("2026-01-05T09:00:00.000Z");
    await addMember({ teamId: team.id, userId: ana.id, roleSlotId: roleSlots[0]!.id });
    const accepted = await createJoinRequest({
      ideaId: idea.id,
      roleSlotId: roleSlots[0]!.id,
      userId: ana.id,
      status: "ACCEPTED",
      decidedAt: earlier,
    });
    const declined = await createJoinRequest({
      ideaId: idea.id,
      roleSlotId: roleSlots[0]!.id,
      userId: ben.id,
      status: "DECLINED",
      decidedAt: earlier,
    });
    const pendingA = await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[1]!.id, userId: cara.id });
    const pendingB = await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[1]!.id, userId: dan.id });
    return { owner, idea, team, earlier, accepted, declined, pending: [pendingA, pendingB] };
  }

  async function statusOf(id: string) {
    return db.joinRequest.findUniqueOrThrow({ where: { id }, select: { status: true, decidedAt: true } });
  }

  it("declines every pending request in the same transaction and leaves decided ones untouched", async () => {
    const { owner, idea, earlier, accepted, declined, pending } = await ideaWithRequests();

    expect(await closeIdea(owner.id, idea.id, testDeps())).toEqual({ ok: true, data: { id: idea.id } });

    for (const request of pending) {
      expect(await statusOf(request.id)).toEqual({ status: "DECLINED", decidedAt: TEST_NOW });
    }
    expect(await statusOf(accepted.id)).toEqual({ status: "ACCEPTED", decidedAt: earlier });
    expect(await statusOf(declined.id)).toEqual({ status: "DECLINED", decidedAt: earlier });
    expect(await db.joinRequest.count({ where: { ideaId: idea.id, status: "PENDING" } })).toBe(0);
  });

  it("leaves pending requests PENDING when the close is refused (non-owner, or team started)", async () => {
    const { idea, team, pending } = await ideaWithRequests();
    const stranger = await createUser();
    expect(await closeIdea(stranger.id, idea.id, testDeps())).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    for (const request of pending) expect((await statusOf(request.id)).status).toBe("PENDING");

    await startTeam(team.id);
    const owner = await db.idea.findUniqueOrThrow({ where: { id: idea.id }, select: { ownerId: true } });
    expect(await closeIdea(owner.ownerId, idea.id, testDeps())).toMatchObject({
      ok: false,
      error: { code: "RULE_VIOLATION" },
    });
    for (const request of pending) expect((await statusOf(request.id)).status).toBe("PENDING");
  });

  it("a request declined by the close can no longer be accepted, and nobody joins", async () => {
    const { owner, idea, team, pending } = await ideaWithRequests();
    await closeIdea(owner.id, idea.id, testDeps());

    const result = await acceptRequest(owner.id, pending[0]!.id, testDeps());
    expect(result.ok).toBe(false);
    expect(await db.teamMember.count({ where: { teamId: team.id } })).toBe(2);
    expect((await db.team.findUniqueOrThrow({ where: { id: team.id } })).memberCount).toBe(2);
    expect((await statusOf(pending[0]!.id)).status).toBe("DECLINED");
  });
});

describe("Team row lock (updateIdea / closeIdea)", () => {
  const LOCK_HOLD_MS = 300;

  it.each(["updateIdea", "closeIdea"] as const)(
    "%s waits for the Team row lock and then sees a start that committed meanwhile",
    async (kind) => {
      const owner = await createUser();
      const { idea, team } = await createIdeaWithTeam({ ownerId: owner.id });
      let settled = false;
      let pending: Promise<Result<{ id: string }>> | undefined;

      await db.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM "Team" WHERE id = ${team.id} FOR UPDATE`;
          const call =
            kind === "updateIdea"
              ? updateIdea(owner.id, idea.id, validInput({ title: "Edited while locked" }), testDeps())
              : closeIdea(owner.id, idea.id, testDeps());
          pending = call.finally(() => {
            settled = true;
          });
          await new Promise((resolve) => setTimeout(resolve, LOCK_HOLD_MS));
          expect(settled).toBe(false);
          await tx.team.update({
            where: { id: team.id },
            data: { status: "STARTED", goal: "Ship it", startedAt: TEST_NOW },
          });
        },
        { timeout: 10_000 },
      );

      expect(await pending).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
      const after = await db.idea.findUniqueOrThrow({ where: { id: idea.id } });
      expect(after.status).toBe("OPEN");
      expect(after.title).toBe(idea.title);
    },
  );
});

describe("idea id from the client (bound action argument)", () => {
  // Server action arguments are decoded from the request, so a hand-made call can send any
  // JSON value as the idea id. It must come back as a typed error, never a thrown Prisma error.
  const forgedIds: unknown[] = [{ not: "x" }, ["a"], 42, null, "", "x".repeat(65)];

  it("closeIdea answers NOT_FOUND for a forged id and changes nothing", async () => {
    const owner = await createUser();
    const other = await createUser();
    const theirs = await createIdeaWithTeam({ ownerId: other.id });
    const request = await createJoinRequest({
      ideaId: theirs.idea.id,
      roleSlotId: theirs.roleSlots[0]!.id,
      userId: (await createUser()).id,
    });

    for (const id of forgedIds) {
      const result = await closeIdea(owner.id, id as string, testDeps());
      expect(result).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    }
    expect((await db.joinRequest.findUniqueOrThrow({ where: { id: request.id } })).status).toBe("PENDING");
    expect((await db.idea.findUniqueOrThrow({ where: { id: theirs.idea.id } })).status).toBe("OPEN");
  });

  it("updateIdea answers NOT_FOUND for a forged id, with valid or invalid input", async () => {
    const owner = await createUser();
    for (const id of forgedIds) {
      expect(await updateIdea(owner.id, id as string, validInput(), testDeps())).toMatchObject({
        ok: false,
        error: { code: "NOT_FOUND" },
      });
      expect(await updateIdea(owner.id, id as string, {}, testDeps())).toMatchObject({
        ok: false,
        error: { code: "NOT_FOUND" },
      });
    }
  });
});
