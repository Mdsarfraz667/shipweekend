import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { getTeamPage } from "@/server/queries/teams";
import { resetDb } from "../setup/reset-db";
import { TEST_NOW, addMember, createDemo, createIdeaWithTeam, createUser, startTeam, testDeps } from "../factories";

beforeEach(resetDb);

const deps = testDeps();

async function setup() {
  const owner = await createUser({ email: "owner@example.com" });
  const member = await createUser({ email: "member@example.com" });
  const stranger = await createUser();
  const { idea, team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id, title: "Weekend app", roles: ["Designer"] });
  await addMember({ teamId: team.id, userId: member.id, roleSlotId: roleSlots[0].id });
  return { owner, member, stranger, idea, team };
}

describe("getTeamPage", () => {
  it("returns null for an unknown team", async () => {
    expect(await getTeamPage("missing", null, deps)).toBeNull();
  });

  it("sets viewer flags for owner, member, non-member and signed-out", async () => {
    const { owner, member, stranger, team } = await setup();
    expect((await getTeamPage(team.id, owner.id, deps))?.viewer).toEqual({ isSignedIn: true, isMember: true, isOwner: true });
    expect((await getTeamPage(team.id, member.id, deps))?.viewer).toEqual({ isSignedIn: true, isMember: true, isOwner: false });
    expect((await getTeamPage(team.id, stranger.id, deps))?.viewer).toEqual({ isSignedIn: true, isMember: false, isOwner: false });
    expect((await getTeamPage(team.id, null, deps))?.viewer).toEqual({ isSignedIn: false, isMember: false, isOwner: false });
  });

  it("returns idea, members with roles, tasks, newest-first updates and the demo", async () => {
    const { owner, member, idea, team } = await setup();
    await startTeam(team.id, "share a link to their weekend project");
    await db.task.create({ data: { teamId: team.id, title: "First", createdById: owner.id, assigneeId: member.id } });
    await db.progressUpdate.create({ data: { teamId: team.id, authorId: owner.id, body: "older", createdAt: TEST_NOW } });
    await db.progressUpdate.create({
      data: { teamId: team.id, authorId: member.id, body: "newer", createdAt: new Date(TEST_NOW.getTime() + 1000) },
    });
    await createDemo({ teamId: team.id, submittedById: owner.id });

    const page = await getTeamPage(team.id, null, deps);
    expect(page?.idea).toMatchObject({ id: idea.id, title: "Weekend app", stack: idea.stack });
    expect(page?.team).toMatchObject({ status: "STARTED", goal: "share a link to their weekend project", memberCount: 2 });
    expect(page?.members.map((m) => [m.id, m.isOwner, m.roleName])).toEqual([
      [owner.id, true, null],
      [member.id, false, "Designer"],
    ]);
    expect(page?.tasks).toHaveLength(1);
    expect(page?.tasks[0].assignee?.id).toBe(member.id);
    expect(page?.updates.map((u) => u.body)).toEqual(["newer", "older"]);
    expect(page?.demo).not.toBeNull();
  });

  it("never contains an email address, token or gate data", async () => {
    const { owner, member, team } = await setup();
    await db.task.create({ data: { teamId: team.id, title: "Task", createdById: owner.id, assigneeId: member.id } });
    await db.progressUpdate.create({ data: { teamId: team.id, authorId: owner.id, body: "hi" } });
    const json = JSON.stringify(await getTeamPage(team.id, owner.id, deps));
    expect(json).not.toContain("@example.com");
    for (const key of ["email", "access_token", "gateStatus", "githubId"]) expect(json).not.toContain(`"${key}"`);
  });

  it("returns the chat link to members only; non-members and signed-out visitors get null", async () => {
    const { owner, member, stranger, team } = await setup();
    await db.team.update({
      where: { id: team.id },
      data: { chatUrl: "https://discord.gg/secret-room", repoUrl: "https://github.com/acme/app" },
    });

    expect((await getTeamPage(team.id, owner.id, deps))?.team.chatUrl).toBe("https://discord.gg/secret-room");
    expect((await getTeamPage(team.id, member.id, deps))?.team.chatUrl).toBe("https://discord.gg/secret-room");
    for (const viewer of [stranger.id, null]) {
      const page = await getTeamPage(team.id, viewer, deps);
      expect(page?.team.chatUrl).toBeNull();
      expect(page?.team.repoUrl).toBe("https://github.com/acme/app");
      expect(JSON.stringify(page)).not.toContain("secret-room");
    }
  });

  it("derives weekendOver and the display status from deps.now (Monday 00:00 UTC)", async () => {
    const { owner, team } = await setup();
    await startTeam(team.id);
    const monday = new Date("2026-01-12T00:00:00.000Z"); // the factory's weekend is Sat 2026-01-10
    const during = await getTeamPage(team.id, owner.id, testDeps({ now: new Date(monday.getTime() - 1) }));
    expect(during?.team).toMatchObject({ status: "STARTED", displayStatus: "STARTED", weekendOver: false });
    const afterwards = await getTeamPage(team.id, owner.id, testDeps({ now: monday }));
    expect(afterwards?.team).toMatchObject({ status: "STARTED", displayStatus: "WEEKEND_OVER", weekendOver: true });

    await createDemo({ teamId: team.id, submittedById: owner.id, markShipped: true });
    const shipped = await getTeamPage(team.id, owner.id, testDeps({ now: monday }));
    expect(shipped?.team).toMatchObject({ status: "SHIPPED", displayStatus: "SHIPPED", weekendOver: true });
  });
});

describe("getTeamPage countdown (F-15)", () => {
  // The default weekend is Saturday 2026-01-10; it closes Monday 2026-01-12 00:00 UTC.
  const saturdayEvening = new Date("2026-01-10T18:30:00.000Z");
  const monday = new Date("2026-01-12T00:00:00.000Z");

  it("says where the weekend is, from the same clock as the status", async () => {
    const { team } = await setup();
    expect((await getTeamPage(team.id, null, deps))?.team.countdown).toEqual({ phase: "before", sentence: "Starts in 3 days" });
    const during = await getTeamPage(team.id, null, testDeps({ now: saturdayEvening }));
    expect(during?.team.countdown).toEqual({ phase: "during", sentence: "Weekend in progress: 1 day 5 hours left" });
    const after = await getTeamPage(team.id, null, testDeps({ now: monday }));
    expect(after?.team).toMatchObject({ weekendOver: true, countdown: { phase: "after", sentence: "Ended today" } });
  });

  it("gives a started team without a demo the time left to submit, until Monday 00:00 UTC", async () => {
    const { team, owner } = await setup();
    expect((await getTeamPage(team.id, null, testDeps({ now: saturdayEvening })))?.team.demoDue).toBeNull(); // still forming
    await startTeam(team.id);
    const page = await getTeamPage(team.id, null, testDeps({ now: saturdayEvening }));
    expect(page?.team.demoDue).toBe("Demo due in 1 day 5 hours (Monday 00:00 UTC)");
    expect((await getTeamPage(team.id, null, testDeps({ now: monday })))?.team.demoDue).toBeNull();

    await createDemo({ teamId: team.id, submittedById: owner.id });
    expect((await getTeamPage(team.id, null, testDeps({ now: saturdayEvening })))?.team.demoDue).toBeNull();
  });
});
