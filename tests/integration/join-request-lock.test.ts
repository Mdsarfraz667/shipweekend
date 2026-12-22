/**
 * requestToJoin re-checks the idea and team under the same Team row lock that closeIdea,
 * startTeam, updateIdea and acceptRequest take. Without it, a close or start that commits
 * between requestToJoin's checks and its INSERT leaves a PENDING request on an idea that can
 * never accept it (close and start decline only the requests that exist when they run).
 *
 * Each test plays the other transaction from its own connection: it takes the row lock,
 * waits until requestToJoin is queued behind it, changes the row, and commits.
 */
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { requestToJoin } from "@/server/services/join-requests";
import { resetDb } from "../setup/reset-db";
import { createIdeaWithTeam, createUser, testDeps } from "../factories";

const WAIT_FOR_WAITER_MS = 5_000;
const POLL_MS = 5;

let monitor: Client;
const openHolders = new Set<Client>();

beforeAll(async () => {
  monitor = new Client({ connectionString: process.env.DATABASE_URL });
  await monitor.connect();
});
afterAll(async () => {
  await monitor.end();
});
beforeEach(resetDb);
afterEach(async () => {
  for (const holder of openHolders) {
    await holder.query("ROLLBACK").catch(() => undefined);
    await holder.end().catch(() => undefined);
  }
  openHolders.clear();
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Fails the test unless some backend of this database is blocked in SELECT … FOR UPDATE. */
async function waitForRowLockWaiter(): Promise<void> {
  const deadline = Date.now() + WAIT_FOR_WAITER_MS;
  for (;;) {
    const { rows } = await monitor.query<{ query: string }>(
      `SELECT query FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    if (rows.some((row) => /FOR UPDATE/i.test(row.query))) return;
    if (Date.now() > deadline) throw new Error(`requestToJoin never queued on the team row lock: ${JSON.stringify(rows)}`);
    await sleep(POLL_MS);
  }
}

/** Opens a transaction holding the team row lock; `commitWith` runs SQL in it and commits. */
async function holdTeamLock(teamId: string) {
  const holder = new Client({ connectionString: process.env.DATABASE_URL });
  await holder.connect();
  openHolders.add(holder);
  await holder.query("BEGIN");
  await holder.query(`SELECT id FROM "Team" WHERE id = $1 FOR UPDATE`, [teamId]);
  return {
    commitWith: async (sql: string, params: unknown[]) => {
      await holder.query(sql, params);
      await holder.query("COMMIT");
      openHolders.delete(holder);
      await holder.end();
    },
  };
}

async function setup() {
  const owner = await createUser();
  const requester = await createUser();
  const { idea, team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id });
  const input = { ideaId: idea.id, roleSlotId: roleSlots[0]!.id, message: "Count me in." };
  return { requester, idea, team, input };
}

describe("requestToJoin under the team row lock", () => {
  it("a close that commits while the request waits leaves no pending request behind", async () => {
    const { requester, idea, team, input } = await setup();
    const lock = await holdTeamLock(team.id);

    const pending = requestToJoin(requester.id, input, testDeps());
    await waitForRowLockWaiter();
    await lock.commitWith(`UPDATE "Idea" SET status = 'CLOSED' WHERE id = $1`, [idea.id]);

    expect(await pending).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION", message: "This idea is closed." } });
    expect(await db.joinRequest.count({ where: { ideaId: idea.id } })).toBe(0);
  });

  it("a start that commits while the request waits leaves no pending request behind", async () => {
    const { requester, idea, team, input } = await setup();
    const lock = await holdTeamLock(team.id);

    const pending = requestToJoin(requester.id, input, testDeps());
    await waitForRowLockWaiter();
    await lock.commitWith(`UPDATE "Team" SET status = 'STARTED', goal = 'Ship it' WHERE id = $1`, [team.id]);

    expect(await pending).toMatchObject({
      ok: false,
      error: { code: "RULE_VIOLATION", message: "This team has already started." },
    });
    expect(await db.joinRequest.count({ where: { ideaId: idea.id } })).toBe(0);
  });

  it("a role removed while the request waits is reported as gone, not as a silent cascade", async () => {
    const { requester, idea, team, input } = await setup();
    const lock = await holdTeamLock(team.id);

    const pending = requestToJoin(requester.id, input, testDeps());
    await waitForRowLockWaiter();
    await lock.commitWith(`DELETE FROM "RoleSlot" WHERE id = $1`, [input.roleSlotId]);

    expect(await pending).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    expect(await db.joinRequest.count({ where: { ideaId: idea.id } })).toBe(0);
  });

  it("returns CONFLICT (no hang, no throw) when the team stays locked past lock_timeout", async () => {
    const { requester, idea, team, input } = await setup();
    const lock = await holdTeamLock(team.id);

    const result = await requestToJoin(requester.id, input, testDeps());
    await lock.commitWith("SELECT 1", []);

    expect(result).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(await db.joinRequest.count({ where: { ideaId: idea.id } })).toBe(0);
  }, 20_000);
});
