import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { getIdeaDetail, isEditable } from "@/server/queries/ideas";
import { resetDb } from "../setup/reset-db";
import { addMember, createIdeaWithTeam, createJoinRequest, createUser, startTeam } from "../factories";

beforeEach(resetDb);

describe("getIdeaDetail (public /ideas/[id] data)", () => {
  it("returns null for an unknown id", async () => {
    expect(await getIdeaDetail("missing")).toBeNull();
  });

  it("never carries an email, token, gate data or the join requests themselves", async () => {
    const owner = await createUser({ email: "owner-secret@example.com" });
    const member = await createUser({ email: "member-secret@example.com" });
    const requester = await createUser({ email: "requester-secret@example.com" });
    const { idea, team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id });
    await addMember({ teamId: team.id, userId: member.id, roleSlotId: roleSlots[0]!.id });
    await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[1]!.id, userId: requester.id, message: "private note" });

    const detail = await getIdeaDetail(idea.id);
    const json = JSON.stringify(detail);

    expect(detail).toMatchObject({ id: idea.id, owner: { username: owner.username } });
    for (const secret of ["secret@example.com", "gateStatus", "gateMergedPrs", "gateContributions", "access_token"]) {
      expect(json).not.toContain(secret);
    }
    // Only a count of requests per role, never who asked or what they wrote.
    expect(json).not.toContain(requester.id);
    expect(json).not.toContain(requester.username!);
    expect(json).not.toContain("private note");
    expect(detail!.roleSlots.map((slot) => slot._count.joinRequests)).toEqual([0, 1]);
  });
});

describe("isEditable (mirrors the updateIdea / closeIdea rule)", () => {
  it("is true only while the idea is OPEN and its team is FORMING", async () => {
    const owner = await createUser();
    const { idea, team } = await createIdeaWithTeam({ ownerId: owner.id });
    expect(isEditable((await getIdeaDetail(idea.id))!)).toBe(true);

    await startTeam(team.id);
    expect(isEditable((await getIdeaDetail(idea.id))!)).toBe(false);

    await db.team.update({ where: { id: team.id }, data: { status: "FORMING" } });
    await db.idea.update({ where: { id: idea.id }, data: { status: "CLOSED" } });
    expect(isEditable((await getIdeaDetail(idea.id))!)).toBe(false);
  });
});
