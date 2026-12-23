/** The limits every pooled connection gets (src/config/database.ts, docs/DECISIONS.md D-031). */
import type { PoolConfig } from "pg";
import { afterEach, describe, expect, it } from "vitest";
import { DB_TIMEOUTS } from "@/config/database";
import { JOIN_TX } from "@/config/join";
import type { PrismaClient } from "@/generated/prisma/client";
import { createDbClient, db } from "@/server/db";

let client: PrismaClient | undefined;
function connect(overrides: PoolConfig): PrismaClient {
  client = createDbClient(process.env.DATABASE_URL!, { max: 1, ...overrides });
  return client;
}
afterEach(async () => {
  await client?.$disconnect();
  client = undefined;
});

const fails = async (work: Promise<unknown>): Promise<Error> => {
  const error = await work.then(() => null, (reason: unknown) => reason);
  expect(error).toBeInstanceOf(Error);
  return error as Error;
};

describe("connection limits", () => {
  it("reach the server on the app's own client", async () => {
    const names = ["lock_timeout", "statement_timeout", "idle_in_transaction_session_timeout"] as const;
    const rows = await db.$queryRaw<{ name: string; ms: number }[]>`
      SELECT name, setting::int AS ms FROM pg_settings WHERE name = ANY(${[...names]})`;
    expect(Object.fromEntries(rows.map((row) => [row.name, row.ms]))).toEqual(
      Object.fromEntries(names.map((name) => [name, DB_TIMEOUTS[name]])),
    );
  });

  it("are ordered so the most precise error comes first", () => {
    const { lock_timeout, statement_timeout, query_timeout, idle_in_transaction_session_timeout, connectionTimeoutMillis } = DB_TIMEOUTS;
    const order = [lock_timeout, statement_timeout, query_timeout, JOIN_TX.timeoutMs, idle_in_transaction_session_timeout];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(new Set(order).size).toBe(order.length);
    // The second waiter on one row waits twice: for its turn, then for the holder.
    expect(statement_timeout).toBeGreaterThan(2 * lock_timeout);
    expect(connectionTimeoutMillis).toBeGreaterThan(JOIN_TX.maxWaitMs);
  });

  it("end a slow statement on the server", async () => {
    const error = await fails(connect({ statement_timeout: 200 }).$queryRaw`SELECT 1 FROM pg_sleep(5)`);
    expect(error.message).toContain("57014");
  });

  it("give up on a server that does not answer, and free the connection", async () => {
    const small = connect({ statement_timeout: 0, query_timeout: 200 });
    await fails(small.$queryRaw`SELECT 1 FROM pg_sleep(5)`);
    // The pool has one connection: this only works when the hung one was dropped.
    expect(await small.$queryRaw`SELECT 1 AS one`).toEqual([{ one: 1 }]);
  });

  it("stop waiting for a free connection", async () => {
    const small = connect({ connectionTimeoutMillis: 200 });
    const slow = small.$queryRaw`SELECT 1 FROM pg_sleep(1)`;
    void slow.then(() => {}, () => {});
    const started = Date.now();
    await fails(Promise.all([slow, small.$queryRaw`SELECT 1`]));
    expect(Date.now() - started).toBeLessThan(900);
    await slow;
  });
});
