import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { acceptRequest, declineRequest } from "@/server/services/join-requests";
import { resetDb } from "../setup/reset-db";
import {
  TEST_NOW,
  addMember,
  createIdeaWithTeam,
  createJoinRequest,
  createUser,
  startTeam,
  testDeps,
} from "../factories";

beforeEach(resetDb);

async function setup(roles = ["Frontend", "Backend", "Design"]) {
  const owner = await createUser();
  const requester = await createUser();
  const created = await createIdeaWithTeam({ ownerId: owner.id, roles });
  const request = await createJoinRequest({
    ideaId: created.idea.id,
    roleSlotId: created.roleSlots[0]!.id,
    userId: requester.id,
  });
  return { owner, requester, request, ...created };
}

/** Everything accept/decline could touch, for "nothing changed" assertions. */
async function snapshot(teamId: string) {
  const [team, members, requests] = await Promise.all([
    db.team.findUniqueOrThrow({ where: { id: teamId }, select: { memberCount: true, status: true } }),
    db.teamMember.findMany({ where: { teamId }, orderBy: { id: "asc" } }),
    db.joinRequest.findMany({ orderBy: { id: "asc" } }),
  ]);
  return { team, members, requests };
}

describe("acceptRequest", () => {
  it("adds the member with the slot, increments memberCount and marks ACCEPTED", async () => {
    const { owner, requester, request, team, roleSlots, idea } = await setup();

    const result = await acceptRequest(owner.id, request.id, testDeps());

    expect(result).toMatchObject({
      ok: true,
      data: { requestId: request.id, ideaId: idea.id, teamId: team.id, memberCount: 2, teamFull: false },
    });
    const member = await db.teamMember.findUniqueOrThrow({ where: { teamId_userId: { teamId: team.id, userId: requester.id } } });
    expect(member).toMatchObject({ roleSlotId: roleSlots[0]!.id, isOwner: false, joinedAt: TEST_NOW });
    expect((await db.team.findUniqueOrThrow({ where: { id: team.id } })).memberCount).toBe(2);
    expect(await db.joinRequest.findUniqueOrThrow({ where: { id: request.id } })).toMatchObject({
      status: "ACCEPTED",
      decidedAt: TEST_NOW,
    });
  });

  it("declines the other pending requests for the same slot and leaves other slots pending", async () => {
    const { owner, request, idea, roleSlots } = await setup();
    const rival = await createUser();
    const otherSlotUser = await createUser();
    const rivalRequest = await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[0]!.id, userId: rival.id });
    const otherSlotRequest = await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[1]!.id, userId: otherSlotUser.id });

    expect((await acceptRequest(owner.id, request.id, testDeps())).ok).toBe(true);

    expect(await db.joinRequest.findUniqueOrThrow({ where: { id: rivalRequest.id } })).toMatchObject({
      status: "DECLINED",
      decidedAt: TEST_NOW,
    });
    expect(await db.joinRequest.findUniqueOrThrow({ where: { id: otherSlotRequest.id } })).toMatchObject({
      status: "PENDING",
      decidedAt: null,
    });
  });

  it("declines every pending request for the idea when the team becomes full", async () => {
    const owner = await createUser();
    const { idea, team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id, roles: ["A", "B", "C"] });
    // Two members already: owner + 1 slotless member + 1 on slot A → accepting B makes 4.
    await addMember({ teamId: team.id, userId: (await createUser()).id });
    await addMember({ teamId: team.id, userId: (await createUser()).id, roleSlotId: roleSlots[0]!.id });
    const winner = await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[1]!.id, userId: (await createUser()).id });
    const forC = await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[2]!.id, userId: (await createUser()).id });

    const result = await acceptRequest(owner.id, winner.id, testDeps());

    expect(result).toMatchObject({ ok: true, data: { memberCount: 4, teamFull: true } });
    expect((await db.joinRequest.findUniqueOrThrow({ where: { id: forC.id } })).status).toBe("DECLINED");
  });

  it.each(["another passing user", "the requester"] as const)("returns FORBIDDEN for %s and changes nothing", async (who) => {
    const { requester, request, team } = await setup();
    const actor = who === "the requester" ? requester : await createUser();
    const before = await snapshot(team.id);

    const result = await acceptRequest(actor.id, request.id, testDeps());

    expect(result).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    expect(await snapshot(team.id)).toEqual(before);
  });

  it.each(["ACCEPTED", "DECLINED"] as const)("fails for an already %s request (CONFLICT) and changes nothing", async (status) => {
    const owner = await createUser();
    const requester = await createUser();
    const { idea, roleSlots, team } = await createIdeaWithTeam({ ownerId: owner.id });
    const request = await createJoinRequest({
      ideaId: idea.id,
      roleSlotId: roleSlots[0]!.id,
      userId: requester.id,
      status,
      decidedAt: TEST_NOW,
    });
    const before = await snapshot(team.id);

    const result = await acceptRequest(owner.id, request.id, testDeps());

    expect(result).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(await snapshot(team.id)).toEqual(before);
  });

  it("fails for a slot that is already filled (CONFLICT) and changes nothing", async () => {
    const { owner, request, team, roleSlots } = await setup();
    await addMember({ teamId: team.id, userId: (await createUser()).id, roleSlotId: roleSlots[0]!.id });
    const before = await snapshot(team.id);

    const result = await acceptRequest(owner.id, request.id, testDeps());

    expect(result).toMatchObject({ ok: false, error: { code: "CONFLICT", message: "That role was just filled." } });
    expect(await snapshot(team.id)).toEqual(before);
  });

  it("never adds a 5th member when 4 people are on the team but every slot looks free", async () => {
    const { owner, request, team } = await setup();
    for (let i = 0; i < 3; i++) await addMember({ teamId: team.id, userId: (await createUser()).id });
    const before = await snapshot(team.id);

    const result = await acceptRequest(owner.id, request.id, testDeps());

    expect(result).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION", message: "This team is already full." } });
    expect(await snapshot(team.id)).toEqual(before);
    expect(await db.teamMember.count({ where: { teamId: team.id } })).toBe(4);
  });

  it("never adds a 5th member even when memberCount has drifted below the real row count", async () => {
    const { owner, request, team } = await setup();
    for (let i = 0; i < 3; i++) await addMember({ teamId: team.id, userId: (await createUser()).id });
    // Tempt it: 4 real rows, but the counter claims 3.
    await db.team.update({ where: { id: team.id }, data: { memberCount: 3 } });

    const result = await acceptRequest(owner.id, request.id, testDeps());

    expect(result).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
    expect(await db.teamMember.count({ where: { teamId: team.id } })).toBe(4);
  });

  it("rejects accepting when the team has started or the idea is closed (RULE_VIOLATION)", async () => {
    const { owner, request, team, idea } = await setup();
    await startTeam(team.id);
    expect(await acceptRequest(owner.id, request.id, testDeps())).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
    await db.team.update({ where: { id: team.id }, data: { status: "FORMING" } });
    await db.idea.update({ where: { id: idea.id }, data: { status: "CLOSED" } });
    expect(await acceptRequest(owner.id, request.id, testDeps())).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
    expect(await db.teamMember.count({ where: { teamId: team.id } })).toBe(1);
  });

  it("returns NOT_FOUND for an unknown request and VALIDATION for a blank id", async () => {
    const owner = await createUser();
    expect(await acceptRequest(owner.id, "missing", testDeps())).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    expect(await acceptRequest(owner.id, "", testDeps())).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
  });
});

describe("declineRequest", () => {
  it("marks the request DECLINED and leaves the team unchanged", async () => {
    const { owner, request, team } = await setup();
    const before = await snapshot(team.id);

    const result = await declineRequest(owner.id, request.id, testDeps());

    expect(result).toMatchObject({ ok: true, data: { requestId: request.id } });
    const after = await snapshot(team.id);
    expect(after.team).toEqual(before.team);
    expect(after.members).toEqual(before.members);
    expect(await db.joinRequest.findUniqueOrThrow({ where: { id: request.id } })).toMatchObject({
      status: "DECLINED",
      decidedAt: TEST_NOW,
    });
  });

  it.each(["another passing user", "the requester"] as const)("returns FORBIDDEN for %s and changes nothing", async (who) => {
    const { requester, request, team } = await setup();
    const actor = who === "the requester" ? requester : await createUser();
    const before = await snapshot(team.id);

    const result = await declineRequest(actor.id, request.id, testDeps());

    expect(result).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    expect(await snapshot(team.id)).toEqual(before);
  });

  it("fails for a request that is no longer pending (CONFLICT)", async () => {
    const { owner, request } = await setup();
    expect((await acceptRequest(owner.id, request.id, testDeps())).ok).toBe(true);
    const result = await declineRequest(owner.id, request.id, testDeps());
    expect(result).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect((await db.joinRequest.findUniqueOrThrow({ where: { id: request.id } })).status).toBe("ACCEPTED");
  });

  it("returns NOT_FOUND for an unknown request", async () => {
    const owner = await createUser();
    expect(await declineRequest(owner.id, "missing", testDeps())).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
  });

  it("an accept and a decline of the same request racing: exactly one wins", async () => {
    for (let i = 0; i < 10; i++) {
      await resetDb();
      const { owner, request, team } = await setup();
      const [accepted, declined] = await Promise.all([
        acceptRequest(owner.id, request.id, testDeps()),
        declineRequest(owner.id, request.id, testDeps()),
      ]);
      expect([accepted.ok, declined.ok].filter(Boolean)).toHaveLength(1);
      const row = await db.joinRequest.findUniqueOrThrow({ where: { id: request.id } });
      const members = await db.teamMember.count({ where: { teamId: team.id } });
      expect(row.status).toBe(accepted.ok ? "ACCEPTED" : "DECLINED");
      expect(members).toBe(accepted.ok ? 2 : 1);
    }
  });
});
