import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import {
  getJoinRequestsForOwner,
  getJoinSectionData,
  getOwnJoinRequest,
  getViewerGateStatus,
} from "@/server/queries/join-requests";
import { resetDb } from "../setup/reset-db";
import { TEST_NOW, addMember, createIdeaWithTeam, createJoinRequest, createUser, startTeam } from "../factories";

beforeEach(resetDb);

describe("join request queries", () => {
  it("getJoinRequestsForOwner splits pending and decided, with requester and role", async () => {
    const owner = await createUser();
    const alice = await createUser({ name: "Alice", username: "alice", image: "https://avatars.example/a.png" });
    const bob = await createUser({ username: "bob" });
    const { idea, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id, roles: ["Frontend", "Backend"] });
    await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[0]!.id, userId: alice.id, message: "Hi" });
    await createJoinRequest({
      ideaId: idea.id,
      roleSlotId: roleSlots[1]!.id,
      userId: bob.id,
      status: "DECLINED",
      decidedAt: TEST_NOW,
    });

    const result = await getJoinRequestsForOwner(idea.id, owner.id);

    expect(result?.pending).toHaveLength(1);
    expect(result?.pending[0]).toMatchObject({
      status: "PENDING",
      message: "Hi",
      role: { id: roleSlots[0]!.id, name: "Frontend" },
      requester: { id: alice.id, name: "Alice", username: "alice", image: "https://avatars.example/a.png" },
    });
    expect(result?.decided.map((r) => r.requester.username)).toEqual(["bob"]);
  });

  it("getJoinRequestsForOwner returns null for anyone but the owner", async () => {
    const owner = await createUser();
    const other = await createUser();
    const { idea } = await createIdeaWithTeam({ ownerId: owner.id });
    expect(await getJoinRequestsForOwner(idea.id, other.id)).toBeNull();
    expect(await getJoinRequestsForOwner("missing", owner.id)).toBeNull();
  });

  it("getOwnJoinRequest returns the viewer's request only", async () => {
    const owner = await createUser();
    const me = await createUser();
    const someoneElse = await createUser();
    const { idea, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id });
    await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[1]!.id, userId: me.id });

    expect(await getOwnJoinRequest(idea.id, me.id)).toMatchObject({ status: "PENDING", roleName: "Backend" });
    expect(await getOwnJoinRequest(idea.id, someoneElse.id)).toBeNull();
  });

  it("getJoinSectionData reports filled roles, members and why requests are closed", async () => {
    const owner = await createUser();
    const member = await createUser();
    const { idea, team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id, roles: ["A", "B"] });
    await addMember({ teamId: team.id, userId: member.id, roleSlotId: roleSlots[0]!.id });

    const open = await getJoinSectionData(idea.id, TEST_NOW);
    expect(open).toMatchObject({
      ownerId: owner.id,
      closedReason: null,
      roles: [
        { name: "A", filled: true },
        { name: "B", filled: false },
      ],
    });
    expect(open?.memberUserIds.sort()).toEqual([owner.id, member.id].sort());

    await startTeam(team.id);
    expect((await getJoinSectionData(idea.id, TEST_NOW))?.closedReason).toBe("This team has already started.");
    await db.idea.update({ where: { id: idea.id }, data: { status: "CLOSED" } });
    expect((await getJoinSectionData(idea.id, TEST_NOW))?.closedReason).toBe("This idea is closed.");
    expect(await getJoinSectionData("missing", TEST_NOW)).toBeNull();
  });

  it("getJoinSectionData says full when every role is filled", async () => {
    const owner = await createUser();
    const { idea, team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id, roles: ["A"] });
    await addMember({ teamId: team.id, userId: (await createUser()).id, roleSlotId: roleSlots[0]!.id });
    expect((await getJoinSectionData(idea.id, TEST_NOW))?.closedReason).toBe("This team is full.");
  });

  it("getViewerGateStatus reads the stored status", async () => {
    const failing = await createUser({ gate: "FAILED" });
    expect(await getViewerGateStatus(failing.id)).toBe("FAILED");
    expect(await getViewerGateStatus("missing")).toBeNull();
  });
});
