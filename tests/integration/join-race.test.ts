/**
 * THE RACE TEST (docs/PLAN.md §6, docs/notes/06-join.md).
 *
 * Many owner accepts for one team fire at the same moment against real PostgreSQL.
 * Afterwards the database must satisfy every team invariant, and every call must have
 * returned a Result (no throws). Each scenario runs ITERATIONS times on fresh data.
 *
 * Proving the calls really overlap: on even iterations a separate connection holds the
 * team row lock while the accepts are fired, and the test waits until PostgreSQL itself
 * reports several backends blocked on that lock (pg_stat_activity.wait_event_type =
 * 'Lock') before releasing it — so many transactions are provably in flight at once and
 * are released together. On odd iterations the accepts run free, with no gate.
 */
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { JOIN_LIMITS } from "@/config/join";
import { db } from "@/server/db";
import type { Result } from "@/server/result";
import { acceptRequest, type AcceptRequestData } from "@/server/services/join-requests";
import { resetDb } from "../setup/reset-db";
import { addMember, createIdeaWithTeam, createJoinRequest, createUser, testDeps } from "../factories";

const ITERATIONS = 20;
const REQUESTERS_PER_SLOT = 4;
const SECOND_SCENARIO_REQUESTS = 10;
/** Gated iterations must see at least this many backends waiting on the team lock. */
const MIN_OBSERVED_LOCK_WAITERS = 2;
/**
 * Upper bound on how long the held lock waits for the accepts to queue. The loop releases as
 * soon as all pooled connections are queued (normally a few ms); the bound only matters on an
 * overloaded machine, where 1.5 s once let the lock go before any transaction had started.
 */
const GATE_WAIT_MS = 10_000;
const POLL_MS = 5;
const TEST_TIMEOUT_MS = 180_000;

let monitor: Client;

beforeAll(async () => {
  monitor = new Client({ connectionString: process.env.DATABASE_URL });
  await monitor.connect();
});
afterAll(async () => {
  await monitor.end();
});
beforeEach(resetDb);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function backendsWaitingOnLocks(): Promise<number> {
  const { rows } = await monitor.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`,
  );
  return rows[0]?.n ?? 0;
}

type Fired = { settled: PromiseSettledResult<Result<AcceptRequestData>>[]; maxLockWaiters: number };

/**
 * Fires every accept at once. When `gated`, a separate connection holds the team lock
 * until PostgreSQL shows waiters piling up behind it (or GATE_WAIT_MS passes).
 */
async function fireAll(ownerId: string, teamId: string, requestIds: string[], gated: boolean): Promise<Fired> {
  const holder = gated ? new Client({ connectionString: process.env.DATABASE_URL }) : null;
  if (holder) {
    await holder.connect();
    await holder.query("BEGIN");
    await holder.query(`SELECT id FROM "Team" WHERE id = $1 FOR UPDATE`, [teamId]);
  }

  let done = false;
  let maxLockWaiters = 0;
  const all = Promise.allSettled(requestIds.map((id) => acceptRequest(ownerId, id, testDeps()))).finally(() => {
    done = true;
  });

  const deadline = Date.now() + GATE_WAIT_MS;
  while (!done && (holder ? Date.now() < deadline : true)) {
    maxLockWaiters = Math.max(maxLockWaiters, await backendsWaitingOnLocks());
    // With the gate, release once every pooled connection is queued on the lock.
    if (holder && maxLockWaiters >= Math.min(requestIds.length, 10)) break;
    await sleep(POLL_MS);
  }
  if (holder) {
    await holder.query("ROLLBACK");
    await holder.end();
  }
  return { settled: await all, maxLockWaiters };
}

/** Invariants, read straight from the database. */
async function assertTeamInvariants(teamId: string, ideaId: string) {
  const [counter] = await db.$queryRaw<{ memberCount: number }[]>`
    SELECT "memberCount" FROM "Team" WHERE id = ${teamId}`;
  const [rows] = await db.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM "TeamMember" WHERE "teamId" = ${teamId}`;
  expect(rows!.n).toBeLessThanOrEqual(JOIN_LIMITS.maxTeamSize);
  expect(counter!.memberCount).toBe(rows!.n);

  const doubleFilled = await db.$queryRaw<{ roleSlotId: string }[]>`
    SELECT "roleSlotId" FROM "TeamMember"
     WHERE "teamId" = ${teamId} AND "roleSlotId" IS NOT NULL
     GROUP BY "roleSlotId" HAVING count(*) > 1`;
  expect(doubleFilled).toEqual([]);

  // Per slot: filled ⇔ exactly one ACCEPTED request, and it belongs to the member in the slot.
  const slots = await db.$queryRaw<{ slotId: string; memberUserId: string | null; accepted: number; acceptedUserId: string | null }[]>`
    SELECT s.id AS "slotId",
           m."userId" AS "memberUserId",
           (SELECT count(*)::int FROM "JoinRequest" r WHERE r."roleSlotId" = s.id AND r.status = 'ACCEPTED') AS "accepted",
           (SELECT r."userId" FROM "JoinRequest" r WHERE r."roleSlotId" = s.id AND r.status = 'ACCEPTED' LIMIT 1) AS "acceptedUserId"
      FROM "RoleSlot" s
      LEFT JOIN "TeamMember" m ON m."roleSlotId" = s.id
     WHERE s."ideaId" = ${ideaId}`;
  for (const slot of slots) {
    if (slot.memberUserId === null) {
      expect(slot.accepted).toBe(0);
    } else if (slot.accepted > 0) {
      // Filled through a request in this test (pre-seeded members have no request).
      expect(slot.accepted).toBe(1);
      expect(slot.acceptedUserId).toBe(slot.memberUserId);
    }
  }
  return { memberRows: rows!.n, slots };
}

/**
 * F-13: notifications written in the same transaction as each decision. Exactly one
 * ACCEPTED per member added (to that member), exactly one DECLINED per declined request
 * (to its requester), nothing for the owner.
 */
async function assertNotifications(ideaId: string, ownerId: string, membersAdded: number) {
  const accepted = await db.notification.findMany({ where: { ideaId, type: "JOIN_REQUEST_ACCEPTED" }, select: { userId: true } });
  expect(accepted).toHaveLength(membersAdded);
  const acceptedUsers = await db.joinRequest.findMany({ where: { ideaId, status: "ACCEPTED" }, select: { userId: true } });
  expect(accepted.map((n) => n.userId).sort()).toEqual(acceptedUsers.map((r) => r.userId).sort());

  const declined = await db.notification.findMany({ where: { ideaId, type: "JOIN_REQUEST_DECLINED" }, select: { userId: true } });
  const declinedUsers = await db.joinRequest.findMany({ where: { ideaId, status: "DECLINED" }, select: { userId: true } });
  expect(declined.map((n) => n.userId).sort()).toEqual(declinedUsers.map((r) => r.userId).sort());

  expect(await db.notification.count({ where: { userId: ownerId } })).toBe(0);
}

/** Every call returned a Result; failures are typed CONFLICT / RULE_VIOLATION. */
function assertAllTyped(settled: Fired["settled"]) {
  const rejected = settled.filter((s) => s.status === "rejected");
  expect(rejected.map((r) => String((r as PromiseRejectedResult).reason))).toEqual([]);
  const results = settled.map((s) => (s as PromiseFulfilledResult<Result<AcceptRequestData>>).value);
  for (const result of results) {
    if (!result.ok) expect(["CONFLICT", "RULE_VIOLATION"]).toContain(result.error.code);
  }
  return results;
}

describe("acceptRequest under simultaneous accepts (real PostgreSQL)", () => {
  it(
    `3 slots × ${REQUESTERS_PER_SLOT} requesters, all accepted at once: exactly one winner per slot, ${ITERATIONS}×`,
    async () => {
      const gatedWaiters: number[] = [];
      for (let i = 0; i < ITERATIONS; i++) {
        await resetDb();
        const owner = await createUser();
        const { idea, team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id, roles: ["Frontend", "Backend", "Design"] });
        const requests = [];
        for (const slot of roleSlots) {
          for (let k = 0; k < REQUESTERS_PER_SLOT; k++) {
            const user = await createUser();
            requests.push(await createJoinRequest({ ideaId: idea.id, roleSlotId: slot.id, userId: user.id }));
          }
        }

        const gated = i % 2 === 0;
        const { settled, maxLockWaiters } = await fireAll(owner.id, team.id, requests.map((r) => r.id), gated);
        if (gated) gatedWaiters.push(maxLockWaiters);

        const results = assertAllTyped(settled);
        const successes = results.filter((r) => r.ok);
        expect(successes).toHaveLength(roleSlots.length);
        const { memberRows, slots } = await assertTeamInvariants(team.id, idea.id);
        expect(memberRows).toBe(1 + roleSlots.length);
        expect(slots.every((s) => s.accepted === 1)).toBe(true);
        await assertNotifications(idea.id, owner.id, successes.length);
        // Team is full: nothing may stay pending.
        expect(await db.joinRequest.count({ where: { ideaId: idea.id, status: "PENDING" } })).toBe(0);
      }
      expect(Math.min(...gatedWaiters)).toBeGreaterThanOrEqual(MIN_OBSERVED_LOCK_WAITERS);
      console.info(`[join-race] scenario 1: lock waiters observed in gated iterations: ${gatedWaiters.join(",")}`);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    `team at 3 members with one free slot, ${SECOND_SCENARIO_REQUESTS} accepts at once: exactly one succeeds, ${ITERATIONS}×`,
    async () => {
      const gatedWaiters: number[] = [];
      for (let i = 0; i < ITERATIONS; i++) {
        await resetDb();
        const owner = await createUser();
        const { idea, team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id, roles: ["Frontend", "Backend", "Design"] });
        await addMember({ teamId: team.id, userId: (await createUser()).id, roleSlotId: roleSlots[0]!.id });
        await addMember({ teamId: team.id, userId: (await createUser()).id, roleSlotId: roleSlots[1]!.id });
        const free = roleSlots[2]!;
        const requests = [];
        for (let k = 0; k < SECOND_SCENARIO_REQUESTS; k++) {
          const user = await createUser();
          requests.push(await createJoinRequest({ ideaId: idea.id, roleSlotId: free.id, userId: user.id }));
        }

        const gated = i % 2 === 0;
        const { settled, maxLockWaiters } = await fireAll(owner.id, team.id, requests.map((r) => r.id), gated);
        if (gated) gatedWaiters.push(maxLockWaiters);

        const results = assertAllTyped(settled);
        expect(results.filter((r) => r.ok)).toHaveLength(1);
        const { memberRows } = await assertTeamInvariants(team.id, idea.id);
        expect(memberRows).toBe(JOIN_LIMITS.maxTeamSize);
        const accepted = await db.joinRequest.count({ where: { roleSlotId: free.id, status: "ACCEPTED" } });
        expect(accepted).toBe(1);
        await assertNotifications(idea.id, owner.id, 1);
        expect(await db.joinRequest.count({ where: { ideaId: idea.id, status: "PENDING" } })).toBe(0);
      }
      expect(Math.min(...gatedWaiters)).toBeGreaterThanOrEqual(MIN_OBSERVED_LOCK_WAITERS);
      console.info(`[join-race] scenario 2: lock waiters observed in gated iterations: ${gatedWaiters.join(",")}`);
    },
    TEST_TIMEOUT_MS,
  );
});
