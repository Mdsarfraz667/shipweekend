import { Client } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JOIN_TX } from "@/config/join";
import { db } from "@/server/db";
import { acceptRequest, declineRequest, translateJoinDbError } from "@/server/services/join-requests";
import { JoinAbort } from "@/server/services/team-lock";
import { resetDb } from "../setup/reset-db";
import { addMember, createIdeaWithTeam, createJoinRequest, createUser, testDeps } from "../factories";

beforeEach(resetDb);

/** Runs `fn`, expects it to throw, and returns the thrown error. */
async function caught(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  throw new Error("expected the database to reject this write");
}

describe("translateJoinDbError (real PostgreSQL errors)", () => {
  it("CHECK memberCount ≤ 4 → RULE_VIOLATION 'team full'", async () => {
    const owner = await createUser();
    const { team } = await createIdeaWithTeam({ ownerId: owner.id });
    const error = await caught(() => db.team.update({ where: { id: team.id }, data: { memberCount: 5 } }));
    expect(translateJoinDbError(error)).toEqual({
      ok: false,
      error: { code: "RULE_VIOLATION", message: "This team is already full." },
    });
  });

  it("unique(roleSlotId) inside a transaction → CONFLICT 'That role was just filled.'", async () => {
    const owner = await createUser();
    const { team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id });
    await addMember({ teamId: team.id, userId: (await createUser()).id, roleSlotId: roleSlots[0]!.id });
    const late = await createUser();
    const error = await caught(() =>
      db.$transaction(async (tx) => {
        await tx.teamMember.create({ data: { teamId: team.id, userId: late.id, roleSlotId: roleSlots[0]!.id } });
      }),
    );
    expect(translateJoinDbError(error)).toEqual({
      ok: false,
      error: { code: "CONFLICT", message: "That role was just filled." },
    });
    expect(await db.teamMember.count({ where: { userId: late.id } })).toBe(0);
  });

  it("unique(ideaId, userId) on JoinRequest → CONFLICT duplicate", async () => {
    const owner = await createUser();
    const user = await createUser();
    const { idea, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id });
    await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[0]!.id, userId: user.id });
    const error = await caught(() => createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[1]!.id, userId: user.id }));
    expect(translateJoinDbError(error)).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
  });

  it("an expired interactive transaction (P2028) → CONFLICT 'try again'", async () => {
    const error = await caught(() =>
      db.$transaction(async () => new Promise((resolve) => setTimeout(resolve, 200)), { timeout: 50 }),
    );
    expect(translateJoinDbError(error)).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
  });

  it("a statement that ran out of time (57014) → CONFLICT 'try again'", async () => {
    const error = await caught(() =>
      db.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL statement_timeout = 100`;
        await tx.$queryRaw`SELECT 1 FROM pg_sleep(5)`;
      }),
    );
    expect(translateJoinDbError(error)).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
  });

  it("returns null for unexpected errors so they are re-thrown, not hidden", async () => {
    const error = await caught(() => db.$queryRaw`SELECT 1/0`);
    expect(translateJoinDbError(error)).toBeNull();
    expect(translateJoinDbError(new Error("boom"))).toBeNull();
  });
});

describe("logging of translated errors", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("logs the codes and the constraint, and no row value", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await createUser({ username: "taken-name" });
    translateJoinDbError(await caught(() => createUser({ username: "taken-name" })));

    expect(warn).toHaveBeenCalledTimes(1);
    const line = String(warn.mock.calls[0]?.[0]);
    expect(line).not.toContain("taken-name");
    expect(JSON.parse(line)).toMatchObject({
      scope: "db",
      fields: { prismaCode: "P2002", sqlState: "23505", constraint: "User_username_key", answer: "CONFLICT" },
    });
  });

  it("logs nothing for a business abort or an unexpected error", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    translateJoinDbError(new JoinAbort({ code: "CONFLICT", message: "That role was just filled." }));
    translateJoinDbError(new Error("boom"));
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("lock wait timeout", () => {
  it(
    "an accept/decline that cannot get the team lock returns CONFLICT and writes nothing",
    async () => {
      const owner = await createUser();
      const { idea, team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id });
      const request = await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[0]!.id, userId: (await createUser()).id });

      // A separate connection holds the team row lock for longer than JOIN_TX.lockTimeoutMs.
      const holder = new Client({ connectionString: process.env.DATABASE_URL });
      await holder.connect();
      try {
        await holder.query("BEGIN");
        await holder.query(`SELECT id FROM "Team" WHERE id = $1 FOR UPDATE`, [team.id]);

        const [accepted, declined] = await Promise.all([
          acceptRequest(owner.id, request.id, testDeps()),
          declineRequest(owner.id, request.id, testDeps()),
        ]);

        expect(accepted).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
        expect(declined).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
      } finally {
        await holder.query("ROLLBACK");
        await holder.end();
      }
      expect(await db.teamMember.count({ where: { teamId: team.id } })).toBe(1);
      expect((await db.joinRequest.findUniqueOrThrow({ where: { id: request.id } })).status).toBe("PENDING");
    },
    JOIN_TX.lockTimeoutMs * 3,
  );
});
