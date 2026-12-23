/**
 * Every service that writes to a Team row or its Idea row gives up after
 * JOIN_TX.lockTimeoutMs with a typed CONFLICT, instead of hanging behind a stuck transaction
 * (docs/DECISIONS.md D-028). accept, decline and requestToJoin are covered in
 * join-errors.test.ts and join-request-lock.test.ts, startTeam in teams-start-lock.test.ts.
 *
 * Each test holds the row lock from its own connection for longer than the timeout, then
 * releases it and repeats the same call to show it works once the row is free.
 */
import { Client } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JOIN_TX } from "@/config/join";
import { db } from "@/server/db";
import type { Result } from "@/server/result";
import { submitDemo } from "@/server/services/demos";
import { closeIdea, updateIdea } from "@/server/services/ideas";
import { rescheduleIdea } from "@/server/services/reschedule";
import { confirmParticipation } from "@/server/services/participation";
import { recordRepoEvent } from "@/server/services/repo-events";
import { addTask, assignTask, postUpdate, toggleTask, updateTeamSettings } from "@/server/services/teams";
import { resetDb } from "../setup/reset-db";
import { addMember, createIdeaWithTeam, createJoinRequest, createUser, startTeam, testDeps } from "../factories";

/** Slack on top of the lock timeout before a call counts as hanging. */
const HANG_MARGIN_MS = 3_000;
const TEST_TIMEOUT_MS = JOIN_TX.lockTimeoutMs * 4;
const BUSY = {
  ok: false,
  error: { code: "CONFLICT", message: "Someone else is updating this team right now. Please try again." },
};
const LOCK_ROW = {
  Team: `SELECT id FROM "Team" WHERE id = $1 FOR UPDATE`,
  Idea: `SELECT id FROM "Idea" WHERE id = $1 FOR UPDATE`,
  Task: `SELECT id FROM "Task" WHERE id = $1 FOR UPDATE`,
} as const;

let holder: Client;

beforeEach(async () => {
  await resetDb();
  holder = new Client({ connectionString: process.env.DATABASE_URL });
  await holder.connect();
});
afterEach(async () => {
  await holder.end();
});

/** Runs `call` while another connection holds the row; "hung" when it outlives the lock timeout. */
async function callWhileLocked(
  table: keyof typeof LOCK_ROW,
  id: string,
  call: () => Promise<Result<unknown>>,
): Promise<Result<unknown> | "hung"> {
  let timer: NodeJS.Timeout | undefined;
  await holder.query("BEGIN");
  await holder.query(LOCK_ROW[table], [id]);
  const pending = call();
  const settled = pending.then(
    () => undefined,
    () => undefined,
  );
  const hung = new Promise<"hung">((resolve) => {
    timer = setTimeout(() => resolve("hung"), JOIN_TX.lockTimeoutMs + HANG_MARGIN_MS);
  });
  try {
    return await Promise.race([pending, hung]);
  } finally {
    clearTimeout(timer);
    await holder.query("ROLLBACK");
    // Nothing may still be running against the database when the next step starts.
    await settled;
  }
}

async function setup() {
  const owner = await createUser();
  const { idea, team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id });
  return { owner, idea, team, roleSlots };
}

describe("closeIdea and the lock timeout", () => {
  it.each(["Team", "Idea"] as const)(
    "returns CONFLICT and changes nothing while the %s row stays locked, then closes once it is free",
    async (table) => {
      const { owner, idea, team, roleSlots } = await setup();
      const requester = await createUser();
      const request = await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[0]!.id, userId: requester.id });
      const close = () => closeIdea(owner.id, idea.id, testDeps());

      expect(await callWhileLocked(table, table === "Team" ? team.id : idea.id, close)).toEqual(BUSY);

      expect((await db.idea.findUniqueOrThrow({ where: { id: idea.id } })).status).toBe("OPEN");
      expect((await db.joinRequest.findUniqueOrThrow({ where: { id: request.id } })).status).toBe("PENDING");

      expect(await close()).toEqual({ ok: true, data: { id: idea.id } });
      expect((await db.idea.findUniqueOrThrow({ where: { id: idea.id } })).status).toBe("CLOSED");
      expect((await db.joinRequest.findUniqueOrThrow({ where: { id: request.id } })).status).toBe("DECLINED");
    },
    TEST_TIMEOUT_MS,
  );
});

describe("other writers of the Team row and the lock timeout", () => {
  it(
    "updateIdea returns CONFLICT while the team stays locked, then saves",
    async () => {
      const { owner, idea, team, roleSlots } = await setup();
      const input = {
        title: "Edited title",
        problem: "Home cooks have no easy way to trade weekly meal plans with neighbours.",
        stack: ["TypeScript"],
        weekendDate: idea.weekendDate.toISOString().slice(0, 10),
        roles: roleSlots.map((slot) => ({ id: slot.id, name: slot.name })),
      };
      const edit = () => updateIdea(owner.id, idea.id, input, testDeps());

      expect(await callWhileLocked("Team", team.id, edit)).toEqual(BUSY);
      expect((await db.idea.findUniqueOrThrow({ where: { id: idea.id } })).title).toBe(idea.title);
      expect(await edit()).toEqual({ ok: true, data: { id: idea.id } });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "rescheduleIdea returns CONFLICT while the team stays locked, then moves the idea",
    async () => {
      const { owner, idea, team } = await setup();
      const afterWeekend = new Date(idea.weekendDate.getTime() + 3 * 24 * 60 * 60 * 1000);
      const move = () => rescheduleIdea(owner.id, { ideaId: idea.id }, testDeps({ now: afterWeekend }));

      expect(await callWhileLocked("Team", team.id, move)).toEqual(BUSY);
      expect((await db.idea.findUniqueOrThrow({ where: { id: idea.id } })).weekendDate).toEqual(idea.weekendDate);
      expect(await move()).toMatchObject({ ok: true });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "submitDemo returns CONFLICT while the team stays locked, then ships",
    async () => {
      const { owner, team } = await setup();
      await startTeam(team.id);
      const input = {
        teamId: team.id,
        liveUrl: "https://my-demo.example.com",
        repoUrl: "https://github.com/example/my-demo",
        description: "A weekend build that tracks who brought snacks.",
      };
      const submit = () => submitDemo(owner.id, input, testDeps());

      expect(await callWhileLocked("Team", team.id, submit)).toEqual(BUSY);
      expect(await db.demo.count()).toBe(0);
      expect(await submit()).toMatchObject({ ok: true });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "updateTeamSettings returns CONFLICT while the team stays locked, then saves",
    async () => {
      const { owner, team } = await setup();
      const save = () => updateTeamSettings(owner.id, { teamId: team.id, goal: "Ship the list" }, testDeps());

      expect(await callWhileLocked("Team", team.id, save)).toEqual(BUSY);
      expect((await db.team.findUniqueOrThrow({ where: { id: team.id } })).goal).toBe(team.goal);
      expect(await save()).toMatchObject({ ok: true, data: { goal: "Ship the list" } });
    },
    TEST_TIMEOUT_MS,
  );
});

describe("inserts that only point to the team, and the connection's lock timeout (D-031)", () => {
  async function startedTeam() {
    const { owner, idea, team, roleSlots } = await setup();
    const mate = await createUser();
    await addMember({ teamId: team.id, userId: mate.id, roleSlotId: roleSlots[0]!.id });
    await startTeam(team.id);
    const repoUrl = "https://github.com/example/my-demo";
    await db.team.update({ where: { id: team.id }, data: { repoUrl } });
    return { ownerId: owner.id, mateId: mate.id, teamId: team.id, repoUrl, weekendDate: idea.weekendDate };
  }
  type Started = Awaited<ReturnType<typeof startedTeam>>;
  const event = { type: "PING", actorLogin: "ana-dev", branch: null, commitCount: null, commitMessage: null, prNumber: null, prTitle: null, url: null } as const;
  const afterWeekend = (team: Started) => testDeps({ now: new Date(team.weekendDate.getTime() + 3 * 24 * 60 * 60 * 1000) });

  it.each<[string, (team: Started) => Promise<Result<unknown>>, () => Promise<number>]>([
    ["addTask", (t) => addTask(t.ownerId, { teamId: t.teamId, title: "Write the list" }, testDeps()), () => db.task.count()],
    ["postUpdate", (t) => postUpdate(t.ownerId, { teamId: t.teamId, body: "Halfway" }, testDeps()), () => db.progressUpdate.count()],
    [
      "confirmParticipation",
      (t) => confirmParticipation(t.ownerId, { teamId: t.teamId, subjectId: t.mateId, tookPart: true }, afterWeekend(t)),
      () => db.participationConfirmation.count(),
    ],
    ["recordRepoEvent", (t) => recordRepoEvent({ teamId: t.teamId, deliveryId: "delivery-1", repoUrl: t.repoUrl, event }, testDeps()), () => db.repoEvent.count()],
  ])(
    "%s returns CONFLICT while the team stays locked, then saves",
    async (_name, write, count) => {
      const team = await startedTeam();
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

      expect(await callWhileLocked("Team", team.teamId, () => write(team))).toEqual(BUSY);
      expect(await count()).toBe(0);
      expect(String(warn.mock.calls[0]?.[0])).toContain('sqlState="55P03"');
      warn.mockRestore();

      expect(await write(team)).toMatchObject({ ok: true });
      expect(await count()).toBe(1);
    },
    TEST_TIMEOUT_MS,
  );
});

describe("task changes and the connection's lock timeout (D-028, D-031)", () => {
  async function teamWithTask() {
    const { owner, team } = await setup();
    await startTeam(team.id);
    const task = await db.task.create({ data: { teamId: team.id, title: "Write the list", createdById: owner.id } });
    return { ownerId: owner.id, teamId: team.id, taskId: task.id };
  }
  type WithTask = Awaited<ReturnType<typeof teamWithTask>>;

  it.each<[string, (t: WithTask) => Promise<Result<unknown>>, (t: WithTask) => { done: boolean; assigneeId: string | null }]>([
    [
      "toggleTask",
      (t) => toggleTask(t.ownerId, { teamId: t.teamId, taskId: t.taskId, done: true }, testDeps()),
      () => ({ done: true, assigneeId: null }),
    ],
    [
      "assignTask",
      (t) => assignTask(t.ownerId, { teamId: t.teamId, taskId: t.taskId, assigneeId: t.ownerId }, testDeps()),
      (t) => ({ done: false, assigneeId: t.ownerId }),
    ],
  ])(
    "%s returns CONFLICT and changes nothing while the task stays locked, then saves",
    async (_name, write, saved) => {
      const ids = await teamWithTask();
      const readTask = () => db.task.findUniqueOrThrow({ where: { id: ids.taskId } });
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

      expect(await callWhileLocked("Task", ids.taskId, () => write(ids))).toEqual(BUSY);
      expect(await readTask()).toMatchObject({ done: false, assigneeId: null });
      expect(String(warn.mock.calls[0]?.[0])).toContain('sqlState="55P03"');
      warn.mockRestore();

      expect(await write(ids)).toMatchObject({ ok: true });
      expect(await readTask()).toMatchObject(saved(ids));
    },
    TEST_TIMEOUT_MS,
  );
});
