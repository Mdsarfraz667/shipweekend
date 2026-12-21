import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "../setup/reset-db";
import {
  TEST_NOW,
  addMember,
  createDemo,
  createIdeaWithTeam,
  createJoinRequest,
  createUser,
  fakeGithub,
  startTeam,
  testDeps,
} from "../factories";

beforeEach(resetDb);

describe("factories", () => {
  it("createUser makes unique users with gate columns", async () => {
    const a = await createUser();
    const b = await createUser({ gate: "FAILED", username: "named-user" });
    const c = await createUser({ gate: "UNCHECKED" });
    expect(a.username).not.toBe(c.username);
    expect(a).toMatchObject({ gateStatus: "PASSED", gateCheckedAt: TEST_NOW });
    expect(b).toMatchObject({ username: "named-user", gateStatus: "FAILED", gateMergedPrs: 5 });
    expect(c).toMatchObject({ gateStatus: "UNCHECKED", gateCheckedAt: null });
  });

  it("createIdeaWithTeam creates idea, slots, team (count 1) and the owner member", async () => {
    const owner = await createUser();
    const { idea, roleSlots, team, ownerMember } = await createIdeaWithTeam({
      ownerId: owner.id,
      roles: ["Design", "API", "Infra"],
    });
    expect(idea.weekendDate.getUTCDay()).toBe(6);
    expect(roleSlots.map((s) => [s.name, s.position])).toEqual([
      ["Design", 0],
      ["API", 1],
      ["Infra", 2],
    ]);
    expect(team).toMatchObject({ ideaId: idea.id, status: "FORMING", memberCount: 1 });
    expect(ownerMember).toMatchObject({ userId: owner.id, isOwner: true, roleSlotId: null });
  });

  it("addMember, createJoinRequest, startTeam and createDemo", async () => {
    const owner = await createUser();
    const joiner = await createUser();
    const { idea, roleSlots, team } = await createIdeaWithTeam({ ownerId: owner.id });

    const request = await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[0].id, userId: joiner.id });
    expect(request.status).toBe("PENDING");

    await addMember({ teamId: team.id, userId: joiner.id, roleSlotId: roleSlots[0].id });
    expect((await db.team.findUniqueOrThrow({ where: { id: team.id } })).memberCount).toBe(2);

    const started = await startTeam(team.id, "Goal");
    expect(started).toMatchObject({ status: "STARTED", goal: "Goal" });

    const demo = await createDemo({ teamId: team.id, submittedById: joiner.id, markShipped: true });
    expect(demo.liveUrl).toMatch(/^https:\/\//);
    expect((await db.team.findUniqueOrThrow({ where: { id: team.id } })).status).toBe("SHIPPED");
  });

  it("testDeps pins the clock and records GitHub calls", async () => {
    const github = fakeGithub({ ok: false, reason: "rate limited" });
    const deps = testDeps({ github });
    expect(deps.now()).toEqual(TEST_NOW);
    expect(await deps.github.fetchStats("u1")).toEqual({ ok: false, reason: "rate limited" });
    expect(github.calls).toEqual(["u1"]);
  });
});
