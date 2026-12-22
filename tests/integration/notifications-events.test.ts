/**
 * F-13: every event writes exactly the right notifications, in the same transaction.
 * Refused or failed actions write none.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { submitDemo } from "@/server/services/demos";
import { closeIdea } from "@/server/services/ideas";
import { acceptRequest, declineRequest, requestToJoin } from "@/server/services/join-requests";
import { startTeam } from "@/server/services/teams";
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
const DEMO = {
  liveUrl: "https://my-demo.example.com",
  repoUrl: "https://github.com/example/my-demo",
  description: "A weekend build that tracks who brought snacks.",
};

async function rows() {
  return db.notification.findMany({
    orderBy: [{ userId: "asc" }, { type: "asc" }],
    select: { userId: true, type: true, actorId: true, ideaId: true, teamId: true, readAt: true, createdAt: true },
  });
}

describe("requestToJoin", () => {
  it("tells the idea owner, and only the owner", async () => {
    const owner = await createUser();
    const requester = await createUser();
    const { idea, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id });

    const result = await requestToJoin(requester.id, { ideaId: idea.id, roleSlotId: roleSlots[0].id }, deps);

    expect(result.ok).toBe(true);
    expect(await rows()).toEqual([
      {
        userId: owner.id,
        type: "JOIN_REQUEST_RECEIVED",
        actorId: requester.id,
        ideaId: idea.id,
        teamId: null,
        readAt: null,
        createdAt: TEST_NOW,
      },
    ]);
  });

  it("writes nothing when the idea is closed", async () => {
    const owner = await createUser();
    const requester = await createUser();
    const { idea, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id, status: "CLOSED" });

    const result = await requestToJoin(requester.id, { ideaId: idea.id, roleSlotId: roleSlots[0].id }, deps);

    expect(result).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
    expect(await db.notification.count()).toBe(0);
  });

  it("writes nothing on a validation failure", async () => {
    const requester = await createUser();

    const result = await requestToJoin(requester.id, { ideaId: "", roleSlotId: "" }, deps);

    expect(result).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(await db.notification.count()).toBe(0);
  });

  it("writes nothing when the database refuses the insert (duplicate request rolled back)", async () => {
    const owner = await createUser();
    const requester = await createUser();
    const { idea, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id });
    await requestToJoin(requester.id, { ideaId: idea.id, roleSlotId: roleSlots[0].id }, deps);

    const again = await requestToJoin(requester.id, { ideaId: idea.id, roleSlotId: roleSlots[1].id }, deps);

    expect(again).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(await db.notification.count()).toBe(1);
  });
});

describe("acceptRequest / declineRequest", () => {
  async function ideaWithRequests() {
    const owner = await createUser();
    const { idea, team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id, roles: ["Frontend", "Backend"] });
    const winner = await createUser();
    const sameSlot = await createUser();
    const otherSlot = await createUser();
    const winnerRequest = await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[0].id, userId: winner.id });
    await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[0].id, userId: sameSlot.id });
    const otherRequest = await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[1].id, userId: otherSlot.id });
    return { owner, idea, team, winner, sameSlot, otherSlot, winnerRequest, otherRequest };
  }

  it("accept tells the requester, and declines (and tells) competitors for the same slot only", async () => {
    const { owner, idea, team, winner, sameSlot, winnerRequest } = await ideaWithRequests();

    const result = await acceptRequest(owner.id, winnerRequest.id, deps);

    expect(result.ok).toBe(true);
    const expected = [
      { userId: winner.id, type: "JOIN_REQUEST_ACCEPTED", actorId: owner.id, ideaId: idea.id, teamId: team.id },
      { userId: sameSlot.id, type: "JOIN_REQUEST_DECLINED", actorId: owner.id, ideaId: idea.id, teamId: null },
    ].sort((a, b) => a.userId.localeCompare(b.userId));
    const written = (await rows()).map((n) => ({ userId: n.userId, type: n.type, actorId: n.actorId, ideaId: n.ideaId, teamId: n.teamId }));
    expect(written).toEqual(expected);
  });

  it("an accept that fills the team declines and tells every remaining requester", async () => {
    const owner = await createUser();
    const { idea, team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id, roles: ["A", "B", "C"] });
    await addMember({ teamId: team.id, userId: (await createUser()).id, roleSlotId: roleSlots[0].id });
    await addMember({ teamId: team.id, userId: (await createUser()).id, roleSlotId: roleSlots[1].id });
    const last = await createUser();
    const waiting = await createUser();
    const lastRequest = await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[2].id, userId: last.id });
    // A pending request for an already filled slot: still declined once the team is full.
    await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[0].id, userId: waiting.id });

    const result = await acceptRequest(owner.id, lastRequest.id, deps);

    expect(result).toMatchObject({ ok: true, data: { teamFull: true } });
    expect(await db.notification.count({ where: { userId: last.id, type: "JOIN_REQUEST_ACCEPTED" } })).toBe(1);
    expect(await db.notification.count({ where: { userId: waiting.id, type: "JOIN_REQUEST_DECLINED" } })).toBe(1);
    expect(await db.notification.count()).toBe(2);
  });

  it("a non-owner's accept writes nothing", async () => {
    const { winnerRequest, otherSlot } = await ideaWithRequests();

    const result = await acceptRequest(otherSlot.id, winnerRequest.id, deps);

    expect(result).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    expect(await db.notification.count()).toBe(0);
  });

  it("accepting an already decided request writes nothing", async () => {
    const { owner, winnerRequest } = await ideaWithRequests();
    await acceptRequest(owner.id, winnerRequest.id, deps);
    const before = await db.notification.count();

    const again = await acceptRequest(owner.id, winnerRequest.id, deps);

    expect(again.ok).toBe(false);
    expect(await db.notification.count()).toBe(before);
  });

  it("decline tells the requester only", async () => {
    const { owner, idea, otherSlot, otherRequest } = await ideaWithRequests();

    const result = await declineRequest(owner.id, otherRequest.id, deps);

    expect(result.ok).toBe(true);
    expect(await rows()).toMatchObject([
      { userId: otherSlot.id, type: "JOIN_REQUEST_DECLINED", actorId: owner.id, ideaId: idea.id },
    ]);
  });

  it("a non-owner's decline writes nothing", async () => {
    const { otherSlot, otherRequest } = await ideaWithRequests();

    const result = await declineRequest(otherSlot.id, otherRequest.id, deps);

    expect(result).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    expect(await db.notification.count()).toBe(0);
  });
});

describe("closeIdea", () => {
  it("tells every pending requester they were declined, and nobody else", async () => {
    const owner = await createUser();
    const { idea, roleSlots, team } = await createIdeaWithTeam({ ownerId: owner.id });
    const member = await createUser();
    await addMember({ teamId: team.id, userId: member.id, roleSlotId: roleSlots[0].id });
    const a = await createUser();
    const b = await createUser();
    const decided = await createUser();
    await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[1].id, userId: a.id });
    await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[1].id, userId: b.id });
    await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[1].id, userId: decided.id, status: "DECLINED" });

    const result = await closeIdea(owner.id, idea.id, deps);

    expect(result.ok).toBe(true);
    const written = await rows();
    expect(written.map((n) => n.userId).sort()).toEqual([a.id, b.id].sort());
    expect(written.every((n) => n.type === "JOIN_REQUEST_DECLINED" && n.actorId === owner.id)).toBe(true);
  });

  it("a non-owner's close writes nothing", async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const { idea, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id });
    await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[0].id, userId: (await createUser()).id });

    const result = await closeIdea(stranger.id, idea.id, deps);

    expect(result).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    expect(await db.notification.count()).toBe(0);
  });
});

describe("startTeam", () => {
  async function formingTeam(goal: string | null) {
    const owner = await createUser();
    const { idea, team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id });
    const member = await createUser();
    await addMember({ teamId: team.id, userId: member.id, roleSlotId: roleSlots[0].id });
    if (goal) await db.team.update({ where: { id: team.id }, data: { goal } });
    const pendingUser = await createUser();
    await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[1].id, userId: pendingUser.id });
    return { owner, member, pendingUser, idea, team };
  }

  it("tells every member except the owner, and declines (and tells) pending requesters", async () => {
    const { owner, member, pendingUser, idea, team } = await formingTeam("ship a demo");

    const result = await startTeam(owner.id, { teamId: team.id }, deps);

    expect(result.ok).toBe(true);
    const written = await rows();
    expect(written).toHaveLength(2);
    expect(written).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ userId: member.id, type: "TEAM_STARTED", actorId: owner.id, ideaId: idea.id, teamId: team.id }),
        expect.objectContaining({ userId: pendingUser.id, type: "JOIN_REQUEST_DECLINED", actorId: owner.id, ideaId: idea.id }),
      ]),
    );
    expect(written.some((n) => n.userId === owner.id)).toBe(false);
  });

  it("writes nothing when the team has no goal", async () => {
    const { owner, team } = await formingTeam(null);

    const result = await startTeam(owner.id, { teamId: team.id }, deps);

    expect(result).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
    expect(await db.notification.count()).toBe(0);
  });

  it("writes nothing when a member who is not the owner tries", async () => {
    const { member, team } = await formingTeam("ship a demo");

    const result = await startTeam(member.id, { teamId: team.id }, deps);

    expect(result).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    expect(await db.notification.count()).toBe(0);
  });
});

describe("submitDemo", () => {
  async function startedTeam() {
    const owner = await createUser();
    const { idea, team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id, roles: ["A", "B"] });
    const m1 = await createUser();
    const m2 = await createUser();
    await addMember({ teamId: team.id, userId: m1.id, roleSlotId: roleSlots[0].id });
    await addMember({ teamId: team.id, userId: m2.id, roleSlotId: roleSlots[1].id });
    await startTeamRow(team.id);
    return { owner, m1, m2, idea, team };
  }

  it("the first submit tells every member except the submitter", async () => {
    const { owner, m1, m2, idea, team } = await startedTeam();

    const result = await submitDemo(m1.id, { teamId: team.id, ...DEMO }, deps);

    expect(result.ok).toBe(true);
    const written = await rows();
    expect(written.map((n) => n.userId).sort()).toEqual([owner.id, m2.id].sort());
    expect(written.every((n) => n.type === "DEMO_SUBMITTED" && n.actorId === m1.id && n.teamId === team.id && n.ideaId === idea.id)).toBe(true);
  });

  it("an edit after the first submit writes nothing", async () => {
    const { owner, team } = await startedTeam();
    await submitDemo(owner.id, { teamId: team.id, ...DEMO }, deps);
    const before = await db.notification.count();

    const edit = await submitDemo(owner.id, { teamId: team.id, ...DEMO, description: "Edited: now with a leaderboard." }, deps);

    expect(edit.ok).toBe(true);
    expect(await db.notification.count()).toBe(before);
  });

  it("a non-member's submit writes nothing", async () => {
    const { team } = await startedTeam();
    const outsider = await createUser();

    const result = await submitDemo(outsider.id, { teamId: team.id, ...DEMO }, deps);

    expect(result).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    expect(await db.notification.count()).toBe(0);
  });

  it("an invalid submit writes nothing", async () => {
    const { owner, team } = await startedTeam();

    const result = await submitDemo(owner.id, { teamId: team.id, ...DEMO, liveUrl: "http://insecure.example.com" }, deps);

    expect(result).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(await db.notification.count()).toBe(0);
  });
});
