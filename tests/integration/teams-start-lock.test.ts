/**
 * startTeam takes the Team row lock (SELECT … FOR UPDATE), the same lock acceptRequest
 * and declineRequest take (docs/notes/06-join.md). So a start and an accept for one team
 * run one after the other, and an accept that runs after a start always sees STARTED and
 * adds nobody.
 *
 * The ordered tests hold the team row lock from a separate connection, queue the calls
 * behind it in a chosen order (checked through pg_stat_activity), then release it.
 * PostgreSQL grants a row lock to waiters in arrival order, so the order is deterministic.
 */
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { acceptRequest } from "@/server/services/join-requests";
import { startTeam } from "@/server/services/teams";
import { resetDb } from "../setup/reset-db";
import { createIdeaWithTeam, createJoinRequest, createUser, testDeps } from "../factories";

const WAIT_FOR_WAITERS_MS = 5_000;
const POLL_MS = 5;
const ITERATIONS = 20;
const LOOP_TIMEOUT_MS = 120_000;

let monitor: Client;

beforeAll(async () => {
  monitor = new Client({ connectionString: process.env.DATABASE_URL });
  await monitor.connect();
});
afterAll(async () => {
  await monitor.end();
});
beforeEach(resetDb);

/** Lock holders still open; released after each test so a failed assertion cannot leave a lock behind. */
const openHolders = new Set<Client>();
afterEach(async () => {
  for (const holder of openHolders) {
    await holder.query("ROLLBACK").catch(() => undefined);
    await holder.end().catch(() => undefined);
  }
  openHolders.clear();
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const ROW_LOCK_STATEMENT = /FOR UPDATE/i;

type Waiter = { pid: number; query: string; blockedBy: number[] };

/** Backends of this test database that PostgreSQL reports as blocked on a heavyweight lock. */
async function lockWaiters(): Promise<Waiter[]> {
  const { rows } = await monitor.query<Waiter>(
    `SELECT pid, query, pg_blocking_pids(pid) AS "blockedBy" FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'
      ORDER BY query_start`,
  );
  return rows;
}

/**
 * Polls until `count` backends are blocked on a lock while running SELECT … FOR UPDATE; fails the
 * test if that never happens (e.g. a call blocks on a later UPDATE instead of the row lock).
 *
 * Only rows whose `query` is the FOR UPDATE count. In pg_stat_activity, `query` comes from a
 * snapshot of backend state taken when the monitor's statement starts, while `wait_event_type`
 * is read live. So a backend that moves from lockTeam's `set_config` to its FOR UPDATE and blocks
 * while the monitor's statement runs can show up as a Lock waiter with the old `set_config`
 * text. A blocked backend cannot move on, so the next poll shows its current statement.
 */
async function waitForRowLockWaiters(count: number): Promise<Waiter[]> {
  const deadline = Date.now() + WAIT_FOR_WAITERS_MS;
  for (;;) {
    const waiters = await lockWaiters();
    const rowLockWaiters = waiters.filter((w) => ROW_LOCK_STATEMENT.test(w.query));
    if (rowLockWaiters.length >= count) return rowLockWaiters;
    if (Date.now() > deadline) {
      throw new Error(`expected ${count} backends blocked in SELECT … FOR UPDATE, saw ${JSON.stringify(waiters)}`);
    }
    await sleep(POLL_MS);
  }
}

/** Holds the team row lock from its own connection until `release()` is called. */
async function holdTeamLock(teamId: string) {
  const holder = new Client({ connectionString: process.env.DATABASE_URL });
  await holder.connect();
  openHolders.add(holder);
  await holder.query("BEGIN");
  await holder.query(`SELECT id FROM "Team" WHERE id = $1 FOR UPDATE`, [teamId]);
  const { rows } = await holder.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
  return {
    pid: rows[0]!.pid,
    release: async () => {
      openHolders.delete(holder);
      await holder.query("ROLLBACK");
      await holder.end();
    },
  };
}

async function setup() {
  const owner = await createUser();
  const requester = await createUser();
  const { idea, team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id, roles: ["Frontend"] });
  await db.team.update({ where: { id: team.id }, data: { goal: "Ship a working demo by Sunday" } });
  const request = await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[0]!.id, userId: requester.id });
  return { owner, requester, idea, team, request };
}

async function readState(teamId: string, requestId: string) {
  const team = await db.team.findUniqueOrThrow({ where: { id: teamId }, select: { status: true, memberCount: true } });
  const members = await db.teamMember.count({ where: { teamId } });
  const request = await db.joinRequest.findUniqueOrThrow({ where: { id: requestId }, select: { status: true } });
  return { teamStatus: team.status, memberCount: team.memberCount, members, requestStatus: request.status };
}

// Starting the team declines the request it never accepted (it would otherwise stay PENDING forever).
const NOT_JOINED = { teamStatus: "STARTED", memberCount: 1, members: 1, requestStatus: "DECLINED" } as const;
const JOINED_THEN_STARTED = { teamStatus: "STARTED", memberCount: 2, members: 2, requestStatus: "ACCEPTED" } as const;

describe("startTeam vs acceptRequest (team row lock)", () => {
  it("an accept after a start is rejected and adds nobody", async () => {
    const { owner, team, request } = await setup();

    expect(await startTeam(owner.id, { teamId: team.id }, testDeps())).toMatchObject({ ok: true });
    const accepted = await acceptRequest(owner.id, request.id, testDeps());

    expect(accepted).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
    expect(await readState(team.id, request.id)).toEqual(NOT_JOINED);
  });

  it("a start after an accept starts the team with the new member", async () => {
    const { owner, team, request } = await setup();

    expect(await acceptRequest(owner.id, request.id, testDeps())).toMatchObject({ ok: true });
    expect(await startTeam(owner.id, { teamId: team.id }, testDeps())).toMatchObject({ ok: true });

    expect(await readState(team.id, request.id)).toEqual(JOINED_THEN_STARTED);
  });

  it("startTeam waits on SELECT … FOR UPDATE; an accept queued behind it is rejected", async () => {
    const { owner, team, request } = await setup();
    const lock = await holdTeamLock(team.id);

    const start = startTeam(owner.id, { teamId: team.id }, testDeps());
    const [startWaiter] = await waitForRowLockWaiters(1);
    // The start is blocked on the row lock itself, not on its later UPDATE, and by the holder.
    expect(startWaiter!.query).toMatch(/FOR UPDATE/i);
    expect(startWaiter!.blockedBy).toEqual([lock.pid]);
    const accept = acceptRequest(owner.id, request.id, testDeps());
    await waitForRowLockWaiters(2);
    await lock.release();

    expect(await start).toMatchObject({ ok: true });
    expect(await accept).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
    expect(await readState(team.id, request.id)).toEqual(NOT_JOINED);
  });

  it("an accept queued before a start joins first, then the start succeeds", async () => {
    const { owner, team, request } = await setup();
    const lock = await holdTeamLock(team.id);

    const accept = acceptRequest(owner.id, request.id, testDeps());
    await waitForRowLockWaiters(1);
    const start = startTeam(owner.id, { teamId: team.id }, testDeps());
    await waitForRowLockWaiters(2);
    await lock.release();

    expect(await accept).toMatchObject({ ok: true });
    expect(await start).toMatchObject({ ok: true });
    expect(await readState(team.id, request.id)).toEqual(JOINED_THEN_STARTED);
  });

  it("start returns CONFLICT (not a hang or a throw) when the lock stays busy past lock_timeout", async () => {
    const { owner, team, request } = await setup();
    const lock = await holdTeamLock(team.id);
    const result = await startTeam(owner.id, { teamId: team.id }, testDeps());
    await lock.release();
    expect(result).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(await readState(team.id, request.id)).toEqual({
      teamStatus: "FORMING",
      memberCount: 1,
      members: 1,
      requestStatus: "PENDING",
    });
  }, 20_000);

  it(
    `concurrent start + accept always ends in one of the two serial outcomes (${ITERATIONS} iterations)`,
    async () => {
      const outcomes = { acceptFirst: 0, startFirst: 0 };
      for (let i = 0; i < ITERATIONS; i++) {
        await resetDb();
        const { owner, team, request } = await setup();
        const gated = i % 2 === 0;
        const lock = gated ? await holdTeamLock(team.id) : null;

        const both = Promise.allSettled([
          startTeam(owner.id, { teamId: team.id }, testDeps()),
          acceptRequest(owner.id, request.id, testDeps()),
        ]);
        if (lock) {
          await waitForRowLockWaiters(2);
          await lock.release();
        }
        const [startSettled, acceptSettled] = await both;

        // Every call returns a Result; none throws.
        expect(startSettled.status).toBe("fulfilled");
        expect(acceptSettled.status).toBe("fulfilled");
        if (startSettled.status !== "fulfilled" || acceptSettled.status !== "fulfilled") return;
        expect(startSettled.value).toMatchObject({ ok: true });

        const state = await readState(team.id, request.id);
        if (acceptSettled.value.ok) {
          outcomes.acceptFirst += 1;
          expect(state).toEqual(JOINED_THEN_STARTED);
        } else {
          outcomes.startFirst += 1;
          expect(acceptSettled.value).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
          expect(state).toEqual(NOT_JOINED);
        }
      }
      expect(outcomes.acceptFirst + outcomes.startFirst).toBe(ITERATIONS);
    },
    LOOP_TIMEOUT_MS,
  );
});
