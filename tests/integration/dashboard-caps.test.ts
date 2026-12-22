import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDashboard } from "@/server/queries/dashboard";
import { resetDb } from "../setup/reset-db";
import { addMember, createIdeaWithTeam, createJoinRequest, createUser, testDeps } from "../factories";

// Small caps so the "and N more" path runs without creating 100+ rows. The real values
// are asserted below against the unmocked module.
vi.mock("@/config/dashboard", () => ({
  DASHBOARD_LIMITS: { ideas: 2, teams: 2, pendingRequests: 2, ownRequests: 2 },
}));

beforeEach(resetDb);

describe("dashboard caps", () => {
  it("the configured caps are 50 ideas, 50 teams, 100 pending requests, 50 own requests", async () => {
    const actual = await vi.importActual<typeof import("@/config/dashboard")>("@/config/dashboard");
    expect(actual.DASHBOARD_LIMITS).toEqual({ ideas: 50, teams: 50, pendingRequests: 100, ownRequests: 50 });
  });

  it("caps every list and reports how many more exist", async () => {
    const viewer = await createUser();
    const other = await createUser();

    // 3 ideas owned by the viewer (so 3 teams too), each with one pending request.
    const mine = [];
    for (let i = 0; i < 3; i++) {
      const created = await createIdeaWithTeam({ ownerId: viewer.id, title: `Mine ${i}`, roles: ["Backend"] });
      const requester = await createUser();
      await createJoinRequest({ ideaId: created.idea.id, roleSlotId: created.roleSlots[0]!.id, userId: requester.id });
      mine.push(created);
    }
    // 3 of the other owner's ideas the viewer requested; on one of them the viewer is also a member.
    for (let i = 0; i < 3; i++) {
      const created = await createIdeaWithTeam({ ownerId: other.id, title: `Theirs ${i}`, roles: ["Frontend", "Backend"] });
      await createJoinRequest({ ideaId: created.idea.id, roleSlotId: created.roleSlots[0]!.id, userId: viewer.id });
      if (i === 0) await addMember({ teamId: created.team.id, userId: viewer.id, roleSlotId: created.roleSlots[1]!.id });
    }

    const dashboard = await getDashboard(viewer.id, testDeps());
    expect(dashboard.ideas.items).toHaveLength(2);
    expect(dashboard.ideas.more).toBe(1);
    // Newest first.
    expect(dashboard.ideas.items.map((i) => i.title)).toEqual(["Mine 2", "Mine 1"]);
    expect(dashboard.teams.items).toHaveLength(2);
    expect(dashboard.teams.more).toBe(2);
    expect(dashboard.pendingRequests.items).toHaveLength(2);
    expect(dashboard.pendingRequests.more).toBe(1);
    // Pending requests are a queue: oldest first.
    expect(dashboard.pendingRequests.items.map((r) => r.idea.title)).toEqual(["Mine 0", "Mine 1"]);
    expect(dashboard.ownRequests.items).toHaveLength(2);
    expect(dashboard.ownRequests.more).toBe(1);
  });
});
