import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { getTeamPage } from "@/server/queries/teams";
import { resetDb } from "../setup/reset-db";
import { TEST_NOW, addMember, createDemo, createIdeaWithTeam, createUser, startTeam } from "../factories";

beforeEach(resetDb);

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
    expect(await getTeamPage("missing", null)).toBeNull();
  });

  it("sets viewer flags for owner, member, non-member and signed-out", async () => {
    const { owner, member, stranger, team } = await setup();
    expect((await getTeamPage(team.id, owner.id))?.viewer).toEqual({ isSignedIn: true, isMember: true, isOwner: true });
    expect((await getTeamPage(team.id, member.id))?.viewer).toEqual({ isSignedIn: true, isMember: true, isOwner: false });
    expect((await getTeamPage(team.id, stranger.id))?.viewer).toEqual({ isSignedIn: true, isMember: false, isOwner: false });
    expect((await getTeamPage(team.id, null))?.viewer).toEqual({ isSignedIn: false, isMember: false, isOwner: false });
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

    const page = await getTeamPage(team.id, null);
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
    const json = JSON.stringify(await getTeamPage(team.id, owner.id));
    expect(json).not.toContain("@example.com");
    for (const key of ["email", "access_token", "gateStatus", "githubId"]) expect(json).not.toContain(`"${key}"`);
  });
});
