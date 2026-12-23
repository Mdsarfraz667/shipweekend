/**
 * closeIdea, updateIdea and submitDemo refuse a caller who may never use the Team row lock
 * before they queue on it (docs/DECISIONS.md D-028), and still check again under the lock.
 * startTeam, updateTeamSettings, rescheduleIdea, accept and decline check first as well.
 *
 * Another connection holds the Team and Idea rows, so a call that tries to lock one of them
 * cannot answer until that connection lets go or the lock timeout ends the wait.
 */
import { Client } from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { JOIN_TX } from "@/config/join";
import { db } from "@/server/db";
import type { Result } from "@/server/result";
import { submitDemo } from "@/server/services/demos";
import { closeIdea, updateIdea } from "@/server/services/ideas";
import { resetDb } from "../setup/reset-db";
import { addMember, createIdeaWithTeam, createUser, startTeam, testDeps } from "../factories";

/** Well under the lock timeout, with room for a loaded machine. */
const PROMPT_MS = JOIN_TX.lockTimeoutMs / 2;
const WAIT_FOR_WAITER_MS = 5_000;
const POLL_MS = 5;
const TEST_TIMEOUT_MS = JOIN_TX.lockTimeoutMs * 4;

let holder: Client;
let monitor: Client;

beforeEach(async () => {
  await resetDb();
  holder = new Client({ connectionString: process.env.DATABASE_URL });
  monitor = new Client({ connectionString: process.env.DATABASE_URL });
  await Promise.all([holder.connect(), monitor.connect()]);
});
afterEach(async () => {
  await Promise.all([holder.end(), monitor.end()]);
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function setup() {
  const owner = await createUser();
  const other = await createUser();
  const { idea, team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id });
  return { ownerId: owner.id, otherId: other.id, idea, team, roleSlots };
}
type Setup = Awaited<ReturnType<typeof setup>>;

const close = (actorId: string, { idea }: Setup) => closeIdea(actorId, idea.id, testDeps());

const edit = (actorId: string, { idea, roleSlots }: Setup) =>
  updateIdea(
    actorId,
    idea.id,
    {
      title: "Edited title",
      problem: "Home cooks have no easy way to trade weekly meal plans with neighbours.",
      stack: ["TypeScript"],
      weekendDate: idea.weekendDate.toISOString().slice(0, 10),
      roles: roleSlots.map((slot) => ({ id: slot.id, name: slot.name })),
    },
    testDeps(),
  );

const submit = (actorId: string, { team }: Setup) =>
  submitDemo(
    actorId,
    {
      teamId: team.id,
      liveUrl: "https://my-demo.example.com",
      repoUrl: "https://github.com/example/my-demo",
      description: "A weekend build that tracks who brought snacks.",
    },
    testDeps(),
  );

async function holdRows({ idea, team }: Setup): Promise<void> {
  await holder.query("BEGIN");
  await holder.query(`SELECT id FROM "Team" WHERE id = $1 FOR UPDATE`, [team.id]);
  await holder.query(`SELECT id FROM "Idea" WHERE id = $1 FOR UPDATE`, [idea.id]);
}

/** The answer while the rows are held, or "waited" when none came within PROMPT_MS. */
async function answerWhileHeld(data: Setup, call: () => Promise<Result<unknown>>): Promise<Result<unknown> | "waited"> {
  await holdRows(data);
  const pending = call();
  const settled = pending.catch(() => undefined);
  try {
    return await Promise.race([pending, sleep(PROMPT_MS).then(() => "waited" as const)]);
  } finally {
    await holder.query("ROLLBACK");
    // Nothing may still be running against the database when the next test starts.
    await settled;
  }
}

/** Fails the test unless some backend of this database is blocked in SELECT … FOR UPDATE. */
async function waitForRowLockWaiter(): Promise<void> {
  const deadline = Date.now() + WAIT_FOR_WAITER_MS;
  for (;;) {
    const { rows } = await monitor.query<{ query: string }>(
      `SELECT query FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    if (rows.some((row) => /FOR UPDATE/i.test(row.query))) return;
    if (Date.now() > deadline) throw new Error("The call never queued on the team row lock.");
    await sleep(POLL_MS);
  }
}

const FORBIDDEN = { ok: false, error: { code: "FORBIDDEN" } };

describe("a caller without permission never waits for the Team row lock", () => {
  it.each([
    ["closeIdea", close],
    ["updateIdea", edit],
  ])(
    "%s answers a non-owner FORBIDDEN at once while the rows are locked",
    async (_name, call) => {
      const data = await setup();

      const answer = await answerWhileHeld(data, () => call(data.otherId, data));

      expect(answer).toMatchObject(FORBIDDEN);
      expect(await db.idea.findUniqueOrThrow({ where: { id: data.idea.id } })).toMatchObject({
        status: "OPEN",
        title: data.idea.title,
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "submitDemo answers a non-member FORBIDDEN at once while the rows are locked",
    async () => {
      const data = await setup();
      await startTeam(data.team.id);

      const answer = await answerWhileHeld(data, () => submit(data.otherId, data));

      expect(answer).toMatchObject(FORBIDDEN);
      expect(await db.demo.count()).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );
});

describe("the check under the lock still decides", () => {
  it.each([
    ["closeIdea", close],
    ["updateIdea", edit],
  ])(
    "%s is FORBIDDEN when the idea changes hands while the owner waits for the lock",
    async (_name, call) => {
      const data = await setup();
      await holdRows(data);

      const pending = call(data.ownerId, data);
      await waitForRowLockWaiter();
      await holder.query(`UPDATE "Idea" SET "ownerId" = $1 WHERE id = $2`, [data.otherId, data.idea.id]);
      await holder.query("COMMIT");

      expect(await pending).toMatchObject(FORBIDDEN);
      expect(await db.idea.findUniqueOrThrow({ where: { id: data.idea.id } })).toMatchObject({
        status: "OPEN",
        title: data.idea.title,
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "submitDemo is FORBIDDEN when the member is removed while they wait for the lock",
    async () => {
      const data = await setup();
      await addMember({ teamId: data.team.id, userId: data.otherId, roleSlotId: data.roleSlots[0]!.id });
      await startTeam(data.team.id);
      await holdRows(data);

      const pending = submit(data.otherId, data);
      await waitForRowLockWaiter();
      await holder.query(`DELETE FROM "TeamMember" WHERE "teamId" = $1 AND "userId" = $2`, [data.team.id, data.otherId]);
      await holder.query("COMMIT");

      expect(await pending).toMatchObject(FORBIDDEN);
      expect(await db.demo.count()).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );
});
