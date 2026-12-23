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
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { JOIN_TX } from "@/config/join";
import { db } from "@/server/db";
import type { Result } from "@/server/result";
import { submitDemo } from "@/server/services/demos";
import { closeIdea, updateIdea } from "@/server/services/ideas";
import { rescheduleIdea } from "@/server/services/reschedule";
import { updateTeamSettings } from "@/server/services/teams";
import { resetDb } from "../setup/reset-db";
import { createIdeaWithTeam, createJoinRequest, createUser, startTeam, testDeps } from "../factories";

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
