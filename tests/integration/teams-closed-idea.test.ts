import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { closeIdea } from "@/server/services/ideas";
import { requestToJoin } from "@/server/services/join-requests";
import { startTeam, updateTeamSettings } from "@/server/services/teams";
import { resetDb } from "../setup/reset-db";
import { TEST_NOW, addMember, createIdeaWithTeam, createUser, testDeps } from "../factories";

beforeEach(resetDb);

const deps = testDeps();

/*
 * Decision (docs/notes/11b-integration.md): startTeam does NOT check that the idea is
 * OPEN. Closing an idea stops new people from joining (no browse listing, no new
 * requests, pending requests declined), but the team that already formed may still
 * start and ship. These tests pin that behaviour so a later change to it is deliberate.
 */
describe("startTeam on a closed idea", () => {
  it("the owner can still set the goal and start the team that formed before the close", async () => {
    const owner = await createUser();
    const member = await createUser();
    const { idea, team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id });
    await addMember({ teamId: team.id, userId: member.id, roleSlotId: roleSlots[0]!.id });

    expect(await closeIdea(owner.id, idea.id, deps)).toMatchObject({ ok: true });
    expect(await updateTeamSettings(owner.id, { teamId: team.id, goal: "post an idea and find a team" }, deps)).toMatchObject({
      ok: true,
    });

    const result = await startTeam(owner.id, { teamId: team.id }, deps);
    expect(result).toEqual({ ok: true, data: { status: "STARTED", startedAt: TEST_NOW } });
    const row = await db.team.findUniqueOrThrow({ where: { id: team.id }, include: { members: true } });
    expect(row.status).toBe("STARTED");
    expect(row.members).toHaveLength(2);
    expect((await db.idea.findUniqueOrThrow({ where: { id: idea.id } })).status).toBe("CLOSED");
  });

  it("the closed idea still takes no new join requests", async () => {
    const owner = await createUser();
    const newcomer = await createUser();
    const { idea, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id });
    await closeIdea(owner.id, idea.id, deps);

    const result = await requestToJoin(newcomer.id, { ideaId: idea.id, roleSlotId: roleSlots[0]!.id, message: "" }, deps);
    expect(result).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
    expect(await db.joinRequest.count()).toBe(0);
  });

  it("only the owner can start it, closed or not", async () => {
    const owner = await createUser();
    const member = await createUser();
    const { idea, team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id });
    await addMember({ teamId: team.id, userId: member.id, roleSlotId: roleSlots[0]!.id });
    await updateTeamSettings(owner.id, { teamId: team.id, goal: "post an idea and find a team" }, deps);
    await closeIdea(owner.id, idea.id, deps);

    expect(await startTeam(member.id, { teamId: team.id }, deps)).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    expect((await db.team.findUniqueOrThrow({ where: { id: team.id } })).status).toBe("FORMING");
  });
});
