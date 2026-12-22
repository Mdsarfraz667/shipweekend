import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import {
  addTask,
  assignTask,
  postUpdate,
  startTeam,
  toggleTask,
  updateTeamSettings,
} from "@/server/services/teams";
import { resetDb } from "../setup/reset-db";
import {
  TEST_NOW,
  addMember,
  createIdeaWithTeam,
  createJoinRequest,
  createUser,
  startTeam as startTeamRow,
  testDeps,
} from "../factories";

beforeEach(resetDb);

const deps = testDeps();
const GOAL = "sign up and post their first idea";

/** Owner + one member on team A; a stranger; a member of a different team B. */
async function setup() {
  const owner = await createUser();
  const member = await createUser();
  const stranger = await createUser();
  const otherOwner = await createUser();
  const a = await createIdeaWithTeam({ ownerId: owner.id });
  await addMember({ teamId: a.team.id, userId: member.id, roleSlotId: a.roleSlots[0].id });
  const b = await createIdeaWithTeam({ ownerId: otherOwner.id });
  return { owner, member, stranger, otherOwner, team: a.team, otherTeam: b.team };
}

async function counts() {
  return { tasks: await db.task.count(), updates: await db.progressUpdate.count() };
}

describe("startTeam", () => {
  it("rejects starting without a goal", async () => {
    const { owner, team } = await setup();
    const result = await startTeam(owner.id, { teamId: team.id }, deps);
    expect(result).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
    expect((await db.team.findUniqueOrThrow({ where: { id: team.id } })).status).toBe("FORMING");
  });

  it("starts with a goal: STARTED and startedAt = deps.now()", async () => {
    const { owner, team } = await setup();
    await db.team.update({ where: { id: team.id }, data: { goal: GOAL } });
    const result = await startTeam(owner.id, { teamId: team.id }, deps);
    expect(result).toEqual({ ok: true, data: { status: "STARTED", startedAt: TEST_NOW } });
    const row = await db.team.findUniqueOrThrow({ where: { id: team.id } });
    expect(row.status).toBe("STARTED");
    expect(row.startedAt).toEqual(TEST_NOW);
  });

  it("rejects starting twice", async () => {
    const { owner, team } = await setup();
    await db.team.update({ where: { id: team.id }, data: { goal: GOAL } });
    expect((await startTeam(owner.id, { teamId: team.id }, deps)).ok).toBe(true);
    const later = testDeps({ now: new Date(TEST_NOW.getTime() + 60_000) });
    const second = await startTeam(owner.id, { teamId: team.id }, later);
    expect(second).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
    expect((await db.team.findUniqueOrThrow({ where: { id: team.id } })).startedAt).toEqual(TEST_NOW);
  });

  it("only one of two simultaneous starts wins", async () => {
    const { owner, team } = await setup();
    await db.team.update({ where: { id: team.id }, data: { goal: GOAL } });
    const results = await Promise.all([
      startTeam(owner.id, { teamId: team.id }, deps),
      startTeam(owner.id, { teamId: team.id }, deps),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  });

  it("a non-owner member cannot start the team", async () => {
    const { member, team } = await setup();
    await db.team.update({ where: { id: team.id }, data: { goal: GOAL } });
    const result = await startTeam(member.id, { teamId: team.id }, deps);
    expect(result).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    expect((await db.team.findUniqueOrThrow({ where: { id: team.id } })).status).toBe("FORMING");
  });

  it("a non-member cannot start the team", async () => {
    const { stranger, otherOwner, team } = await setup();
    await db.team.update({ where: { id: team.id }, data: { goal: GOAL } });
    for (const actor of [stranger, otherOwner]) {
      expect(await startTeam(actor.id, { teamId: team.id }, deps)).toMatchObject({
        ok: false,
        error: { code: "FORBIDDEN" },
      });
    }
  });

  it("declines every pending join request when the team starts, so none is left waiting forever", async () => {
    const owner = await createUser();
    const [early, late] = [await createUser(), await createUser()];
    const { idea, team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id });
    await db.team.update({ where: { id: team.id }, data: { goal: GOAL } });
    const pendingA = await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[0].id, userId: early.id });
    const pendingB = await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[1].id, userId: late.id });

    expect((await startTeam(owner.id, { teamId: team.id }, deps)).ok).toBe(true);

    const rows = await db.joinRequest.findMany({
      where: { id: { in: [pendingA.id, pendingB.id] } },
      select: { status: true, decidedAt: true },
    });
    expect(rows).toEqual([
      { status: "DECLINED", decidedAt: TEST_NOW },
      { status: "DECLINED", decidedAt: TEST_NOW },
    ]);
  });

  it("a start that fails leaves pending join requests untouched", async () => {
    const owner = await createUser();
    const requester = await createUser();
    const { idea, team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id });
    const pending = await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[0].id, userId: requester.id });

    // No goal yet → RULE_VIOLATION.
    expect((await startTeam(owner.id, { teamId: team.id }, deps)).ok).toBe(false);

    expect((await db.joinRequest.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe("PENDING");
  });

  it("unknown team → NOT_FOUND", async () => {
    const { owner } = await setup();
    expect(await startTeam(owner.id, { teamId: "missing" }, deps)).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
  });
});

describe("updateTeamSettings", () => {
  it("owner sets goal and links; empty link clears it", async () => {
    const { owner, team } = await setup();
    const result = await updateTeamSettings(
      owner.id,
      { teamId: team.id, goal: `  ${GOAL}  `, repoUrl: "https://github.com/acme/app", chatUrl: "https://discord.gg/abc" },
      deps,
    );
    expect(result).toEqual({
      ok: true,
      data: { goal: GOAL, repoUrl: "https://github.com/acme/app", chatUrl: "https://discord.gg/abc" },
    });
    const cleared = await updateTeamSettings(owner.id, { teamId: team.id, chatUrl: "" }, deps);
    expect(cleared).toEqual({ ok: true, data: { goal: GOAL, repoUrl: "https://github.com/acme/app", chatUrl: null } });
  });

  it("a non-owner member gets FORBIDDEN and nothing changes", async () => {
    const { member, team } = await setup();
    const result = await updateTeamSettings(member.id, { teamId: team.id, goal: GOAL }, deps);
    expect(result).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    expect((await db.team.findUniqueOrThrow({ where: { id: team.id } })).goal).toBeNull();
  });

  it("a non-member gets FORBIDDEN", async () => {
    const { stranger, team } = await setup();
    const result = await updateTeamSettings(stranger.id, { teamId: team.id, repoUrl: "https://github.com/x/y" }, deps);
    expect(result).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
  });

  it.each([
    "http://github.com/acme/app",
    "javascript:alert(1)",
    "data:text/html,hi",
    "https://",
    "https:///path",
    "garbage",
    "https://user:pass@github.com/x",
    `https://example.com/${"a".repeat(300)}`,
  ])("rejects the link %s", async (url) => {
    const { owner, team } = await setup();
    for (const field of ["repoUrl", "chatUrl"] as const) {
      const result = await updateTeamSettings(owner.id, { teamId: team.id, [field]: url }, deps);
      expect(result).toMatchObject({ ok: false, error: { code: "VALIDATION", fieldErrors: { [field]: expect.any(Array) } } });
    }
    const row = await db.team.findUniqueOrThrow({ where: { id: team.id } });
    expect([row.repoUrl, row.chatUrl]).toEqual([null, null]);
  });

  it("enforces goal length 5–200 (after trimming)", async () => {
    const { owner, team } = await setup();
    for (const goal of ["abcd", "   ab   ", "x".repeat(201)]) {
      expect(await updateTeamSettings(owner.id, { teamId: team.id, goal }, deps)).toMatchObject({
        ok: false,
        error: { code: "VALIDATION", fieldErrors: { goal: expect.any(Array) } },
      });
    }
    for (const goal of ["abcde", "x".repeat(200)]) {
      expect((await updateTeamSettings(owner.id, { teamId: team.id, goal }, deps)).ok).toBe(true);
    }
  });
});

describe("tasks and updates: who may write", () => {
  it("a member can add, assign and toggle tasks and post updates", async () => {
    const { owner, member, team } = await setup();
    const added = await addTask(member.id, { teamId: team.id, title: "Set up the repo", assigneeId: owner.id }, deps);
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const { taskId } = added.data;

    expect(await assignTask(owner.id, { teamId: team.id, taskId, assigneeId: member.id }, deps)).toEqual({
      ok: true,
      data: { taskId, assigneeId: member.id },
    });
    expect(await toggleTask(member.id, { teamId: team.id, taskId, done: true }, deps)).toEqual({
      ok: true,
      data: { taskId, done: true },
    });
    expect((await postUpdate(member.id, { teamId: team.id, body: "Repo is up." }, deps)).ok).toBe(true);

    const task = await db.task.findUniqueOrThrow({ where: { id: taskId } });
    expect(task).toMatchObject({ title: "Set up the repo", done: true, assigneeId: member.id, createdById: member.id });
    const update = await db.progressUpdate.findFirstOrThrow({ where: { teamId: team.id } });
    expect(update).toMatchObject({ body: "Repo is up.", authorId: member.id, createdAt: TEST_NOW });
  });

  it.each(["stranger", "otherOwner"] as const)("%s (not on this team) gets FORBIDDEN and nothing is written", async (who) => {
    const ctx = await setup();
    const actor = ctx[who];
    const task = await db.task.create({ data: { teamId: ctx.team.id, title: "Existing", createdById: ctx.owner.id } });
    const before = await counts();

    const results = [
      await addTask(actor.id, { teamId: ctx.team.id, title: "Sneaky task" }, deps),
      await toggleTask(actor.id, { teamId: ctx.team.id, taskId: task.id, done: true }, deps),
      await assignTask(actor.id, { teamId: ctx.team.id, taskId: task.id, assigneeId: ctx.owner.id }, deps),
      await postUpdate(actor.id, { teamId: ctx.team.id, body: "Hello" }, deps),
    ];
    for (const result of results) expect(result).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });

    expect(await counts()).toEqual(before);
    expect(await db.task.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({ done: false, assigneeId: null });
  });

  it("validates task title and update body length", async () => {
    const { member, team } = await setup();
    for (const title of ["a", " a ", "x".repeat(121)]) {
      expect(await addTask(member.id, { teamId: team.id, title }, deps)).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    }
    for (const body of ["", "   ", "x".repeat(501)]) {
      expect(await postUpdate(member.id, { teamId: team.id, body }, deps)).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    }
    expect((await addTask(member.id, { teamId: team.id, title: "ok" }, deps)).ok).toBe(true);
    expect((await postUpdate(member.id, { teamId: team.id, body: "x".repeat(500) }, deps)).ok).toBe(true);
  });
});

describe("assignees and cross-team ids", () => {
  it("the assignee must be a member of the same team", async () => {
    const { owner, stranger, otherOwner, team } = await setup();
    for (const assignee of [stranger, otherOwner]) {
      expect(await addTask(owner.id, { teamId: team.id, title: "Do it", assigneeId: assignee.id }, deps)).toMatchObject({
        ok: false,
        error: { code: "RULE_VIOLATION" },
      });
    }
    expect(await db.task.count()).toBe(0);

    const task = await db.task.create({ data: { teamId: team.id, title: "Existing", createdById: owner.id } });
    expect(await assignTask(owner.id, { teamId: team.id, taskId: task.id, assigneeId: stranger.id }, deps)).toMatchObject({
      ok: false,
      error: { code: "RULE_VIOLATION" },
    });
    expect(await assignTask(owner.id, { teamId: team.id, taskId: task.id, assigneeId: "" }, deps)).toEqual({
      ok: true,
      data: { taskId: task.id, assigneeId: null },
    });
  });

  it("a task from another team cannot be toggled or assigned", async () => {
    const { owner, otherOwner, team, otherTeam } = await setup();
    const foreign = await db.task.create({ data: { teamId: otherTeam.id, title: "Theirs", createdById: otherOwner.id } });

    // Through my own team id: the task is not on my team.
    expect(await toggleTask(owner.id, { teamId: team.id, taskId: foreign.id, done: true }, deps)).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
    expect(await assignTask(owner.id, { teamId: team.id, taskId: foreign.id, assigneeId: owner.id }, deps)).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
    // Through their team id: I am not a member.
    expect(await toggleTask(owner.id, { teamId: otherTeam.id, taskId: foreign.id, done: true }, deps)).toMatchObject({
      ok: false,
      error: { code: "FORBIDDEN" },
    });
    expect(await db.task.findUniqueOrThrow({ where: { id: foreign.id } })).toMatchObject({ done: false, assigneeId: null });
  });

  it("unknown team or task ids → NOT_FOUND", async () => {
    const { owner, team } = await setup();
    expect(await addTask(owner.id, { teamId: "nope", title: "Task" }, deps)).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    expect(await postUpdate(owner.id, { teamId: "nope", body: "Hi" }, deps)).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    expect(await updateTeamSettings(owner.id, { teamId: "nope", goal: GOAL }, deps)).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
    expect(await toggleTask(owner.id, { teamId: team.id, taskId: "nope", done: true }, deps)).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
    expect(await assignTask(owner.id, { teamId: team.id, taskId: "nope", assigneeId: null }, deps)).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
  });

  it("works on a started team too", async () => {
    const { member, team } = await setup();
    await startTeamRow(team.id);
    expect((await addTask(member.id, { teamId: team.id, title: "Polish" }, deps)).ok).toBe(true);
  });
});
