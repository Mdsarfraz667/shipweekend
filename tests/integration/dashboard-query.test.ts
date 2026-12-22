import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { getDashboard } from "@/server/queries/dashboard";
import { getPendingRequesterFits } from "@/server/queries/matching";
import { resetDb } from "../setup/reset-db";
import {
  TEST_NOW,
  addMember,
  createDemo,
  createIdeaWithTeam,
  createJoinRequest,
  createUser,
  startTeam,
  testDeps,
} from "../factories";

beforeEach(resetDb);

const PROFILE = {
  skills: ["go", "postgres"],
  experienceLevel: "ADVANCED" as const,
  timezone: "Europe/Lisbon",
  availability: "FULL_WEEKEND" as const,
  profileCompletedAt: TEST_NOW,
};

const CHAT_URL = "https://chat.example.com/invite/secret-room";
// Weekend of Saturday 2026-01-10 (TEST_NOW is Wednesday 2026-01-07): closes Monday 2026-01-12 00:00 UTC.
const SATURDAY = new Date("2026-01-10T00:00:00.000Z");
const AFTER_WEEKEND = new Date("2026-01-14T09:00:00.000Z");

/**
 * Viewer owns "Mine" (2 open roles, one pending + one declined request) and is the
 * Frontend member of a started team owned by someone else. Another owner has their own
 * idea with a pending request (from the viewer, and from a stranger).
 */
async function seedWorld() {
  const viewer = await createUser({ ...PROFILE, email: "viewer-private@example.com" });
  const requester = await createUser({ ...PROFILE, email: "requester-private@example.com", skills: ["go"] });
  const declined = await createUser({ email: "declined-private@example.com" });
  const other = await createUser({ email: "other-owner-private@example.com" });
  const stranger = await createUser({ email: "stranger-private@example.com" });

  const mine = await createIdeaWithTeam({ ownerId: viewer.id, title: "Mine", weekendDate: SATURDAY, roles: ["Frontend", "Backend"] });
  const pending = await createJoinRequest({ ideaId: mine.idea.id, roleSlotId: mine.roleSlots[1]!.id, userId: requester.id, message: "API please" });
  await createJoinRequest({
    ideaId: mine.idea.id,
    roleSlotId: mine.roleSlots[0]!.id,
    userId: declined.id,
    status: "DECLINED",
    decidedAt: TEST_NOW,
  });

  const theirs = await createIdeaWithTeam({ ownerId: other.id, title: "Theirs", weekendDate: SATURDAY, roles: ["Frontend", "Design"] });
  await addMember({ teamId: theirs.team.id, userId: viewer.id, roleSlotId: theirs.roleSlots[0]!.id });
  await db.team.update({ where: { id: theirs.team.id }, data: { chatUrl: CHAT_URL } });
  await startTeam(theirs.team.id, "track weekend tasks");
  await db.task.createMany({
    data: [
      { teamId: theirs.team.id, title: "one", done: true, createdById: other.id },
      { teamId: theirs.team.id, title: "two", done: false, createdById: other.id },
      { teamId: theirs.team.id, title: "three", done: true, createdById: viewer.id },
    ],
  });

  const third = await createIdeaWithTeam({ ownerId: other.id, title: "Third", weekendDate: SATURDAY, roles: ["Backend"] });
  const ownRequest = await createJoinRequest({ ideaId: third.idea.id, roleSlotId: third.roleSlots[0]!.id, userId: viewer.id });
  const strangerRequest = await createJoinRequest({ ideaId: theirs.idea.id, roleSlotId: theirs.roleSlots[1]!.id, userId: stranger.id });

  return { viewer, requester, other, stranger, mine, theirs, third, pending, ownRequest, strangerRequest };
}

describe("getDashboard", () => {
  it("returns only the viewer's ideas, teams, incoming pending requests and own pending requests", async () => {
    const w = await seedWorld();
    const dashboard = await getDashboard(w.viewer.id, testDeps());

    expect(dashboard.pendingRequests.items.map((r) => r.id)).toEqual([w.pending.id]);
    const [request] = dashboard.pendingRequests.items;
    expect(request).toMatchObject({
      roleName: "Backend",
      message: "API please",
      idea: { id: w.mine.idea.id, title: "Mine" },
      requester: { username: w.requester.username },
    });
    // The fit line from the matching code, worded for the owner.
    expect(request!.fit?.role).toBe("Backend");
    expect(request!.fit?.reasons.length).toBeGreaterThan(0);

    expect(dashboard.ideas.items.map((i) => i.title)).toEqual(["Mine"]);
    expect(dashboard.teams.items.map((t) => t.idea.title).sort()).toEqual(["Mine", "Theirs"]);
    expect(dashboard.ownRequests.items.map((r) => r.id)).toEqual([w.ownRequest.id]);
    expect(dashboard.ownRequests.items[0]).toMatchObject({ roleName: "Backend", idea: { title: "Third" } });
  });

  it("never shows another owner's requests, and decided requests are not pending", async () => {
    const w = await seedWorld();
    const ids = (await getDashboard(w.viewer.id, testDeps())).pendingRequests.items.map((r) => r.id);
    expect(ids).not.toContain(w.strangerRequest.id);
    expect(ids).not.toContain(w.ownRequest.id);
    expect(ids).toHaveLength(1);

    // The other owner sees the stranger's request and the viewer's, not the viewer's incoming one.
    const theirs = await getDashboard(w.other.id, testDeps());
    expect(theirs.pendingRequests.items.map((r) => r.id).sort()).toEqual([w.ownRequest.id, w.strangerRequest.id].sort());

    await db.joinRequest.update({ where: { id: w.pending.id }, data: { status: "ACCEPTED", decidedAt: TEST_NOW } });
    const after = await getDashboard(w.viewer.id, testDeps());
    expect(after.pendingRequests).toEqual({ items: [], more: 0 });
    expect(after.ideas.items[0]!.pendingCount).toBe(0);
  });

  it("counts members, pending requests and tasks done, with the same state words as the idea and team pages", async () => {
    const w = await seedWorld();
    const dashboard = await getDashboard(w.viewer.id, testDeps());

    expect(dashboard.ideas.items[0]).toMatchObject({
      id: w.mine.idea.id,
      teamId: w.mine.team.id,
      availability: "OPEN",
      memberCount: 1,
      maxMembers: 4,
      pendingCount: 1,
    });

    const team = dashboard.teams.items.find((t) => t.id === w.theirs.team.id)!;
    expect(team).toMatchObject({
      isOwner: false,
      roleName: "Frontend",
      displayStatus: "STARTED",
      goal: "track weekend tasks",
      memberCount: 2,
      tasksDone: 2,
      tasksTotal: 3,
      hasDemo: false,
      next: { sentence: "Submit the demo before Monday 00:00 UTC" },
    });
    const own = dashboard.teams.items.find((t) => t.id === w.mine.team.id)!;
    expect(own).toMatchObject({ isOwner: true, roleName: "Owner", displayStatus: "FORMING", tasksDone: 0, tasksTotal: 0 });
    expect(own.next.sentence).toBe("Set the goal");
  });

  it("after the weekend: shipped idea, unanswered confirmations, then nothing left", async () => {
    const w = await seedWorld();
    await createDemo({ teamId: w.theirs.team.id, submittedById: w.viewer.id, markShipped: true });
    const after = testDeps({ now: AFTER_WEEKEND });

    let team = (await getDashboard(w.viewer.id, after)).teams.items.find((t) => t.id === w.theirs.team.id)!;
    expect(team).toMatchObject({ displayStatus: "SHIPPED", hasDemo: true, next: { sentence: "Confirm who took part" } });

    await db.participationConfirmation.create({
      data: { teamId: w.theirs.team.id, confirmerId: w.viewer.id, subjectId: w.other.id, tookPart: true },
    });
    const dashboard = await getDashboard(w.viewer.id, after);
    team = dashboard.teams.items.find((t) => t.id === w.theirs.team.id)!;
    expect(team.next.sentence).toBe("Nothing left to do");
    // The viewer's own forming idea is past its weekend.
    expect(dashboard.ideas.items[0]!.availability).toBe("WEEKEND_OVER");
    expect(dashboard.teams.items.find((t) => t.id === w.mine.team.id)!.displayStatus).toBe("WEEKEND_OVER");
  });

  it("getPendingRequesterFits skips requests on someone else's idea and decided requests", async () => {
    const w = await seedWorld();
    expect(await getPendingRequesterFits(w.viewer.id, [w.strangerRequest.id, w.ownRequest.id])).toEqual({});
    expect(Object.keys(await getPendingRequesterFits(w.viewer.id, [w.pending.id]))).toEqual([w.pending.id]);
    await db.joinRequest.update({ where: { id: w.pending.id }, data: { status: "DECLINED", decidedAt: TEST_NOW } });
    expect(await getPendingRequesterFits(w.viewer.id, [w.pending.id])).toEqual({});
    expect(await getPendingRequesterFits(w.viewer.id, [])).toEqual({});
  });

  it("a signed-in user with nothing gets empty lists", async () => {
    await seedWorld();
    const fresh = await createUser();
    expect(await getDashboard(fresh.id, testDeps())).toEqual({
      pendingRequests: { items: [], more: 0 },
      ideas: { items: [], more: 0 },
      teams: { items: [], more: 0 },
      ownRequests: { items: [], more: 0 },
    });
  });

  it("the serialized result has no email, gate data, or chat link of a team the viewer is not on", async () => {
    const w = await seedWorld();
    // The stranger is on no team with the chat link; the viewer's own result must not carry it either.
    for (const userId of [w.stranger.id, w.viewer.id, w.other.id]) {
      const json = JSON.stringify(await getDashboard(userId, testDeps()));
      expect(json).not.toContain("@example.com");
      // Field names too (the fit sentences are public profile data, as on the idea page).
      expect(json).not.toMatch(/"email"|"gate[A-Za-z]*"|"githubCreatedAt"|"chatUrl"|"ownerId"|"userId"|"token"/);
      expect(json).not.toContain(CHAT_URL);
    }
  });
});
