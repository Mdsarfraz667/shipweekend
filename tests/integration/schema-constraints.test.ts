import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "../setup/reset-db";
import { addMember, createIdeaWithTeam, createJoinRequest, createUser, startTeam } from "../factories";

beforeEach(resetDb);

describe("database constraints (real PostgreSQL)", () => {
  it("CHECK rejects Team.memberCount = 5 and 0", async () => {
    const owner = await createUser();
    const { team } = await createIdeaWithTeam({ ownerId: owner.id });

    await expect(db.team.update({ where: { id: team.id }, data: { memberCount: 5 } })).rejects.toThrow(
      /Team_memberCount_check|check constraint/i,
    );
    await expect(db.team.update({ where: { id: team.id }, data: { memberCount: 0 } })).rejects.toThrow(
      /Team_memberCount_check|check constraint/i,
    );
    await expect(db.team.update({ where: { id: team.id }, data: { memberCount: 4 } })).resolves.toMatchObject({
      memberCount: 4,
    });
  });

  it("CHECK blocks a fifth member through addMember", async () => {
    const owner = await createUser();
    const { team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id, roles: ["A", "B", "C"] });
    for (const slot of roleSlots) {
      await addMember({ teamId: team.id, userId: (await createUser()).id, roleSlotId: slot.id });
    }
    const extra = await createUser();
    await expect(addMember({ teamId: team.id, userId: extra.id })).rejects.toThrow();
    expect(await db.teamMember.count({ where: { teamId: team.id } })).toBe(4);
    expect((await db.team.findUniqueOrThrow({ where: { id: team.id } })).memberCount).toBe(4);
  });

  it("unique(roleSlotId) rejects two members on one slot", async () => {
    const owner = await createUser();
    const { team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id });
    await addMember({ teamId: team.id, userId: (await createUser()).id, roleSlotId: roleSlots[0].id });
    await expect(
      addMember({ teamId: team.id, userId: (await createUser()).id, roleSlotId: roleSlots[0].id }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("unique(teamId, userId) rejects joining the same team twice", async () => {
    const owner = await createUser();
    const { team } = await createIdeaWithTeam({ ownerId: owner.id });
    await expect(addMember({ teamId: team.id, userId: owner.id })).rejects.toMatchObject({ code: "P2002" });
  });

  it("unique(ideaId, userId) rejects a duplicate JoinRequest", async () => {
    const owner = await createUser();
    const applicant = await createUser();
    const { idea, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id });
    await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[0].id, userId: applicant.id });
    await expect(
      createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[1].id, userId: applicant.id }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  describe("ParticipationConfirmation", () => {
    async function startedTeamWithTwoMembers() {
      const owner = await createUser();
      const member = await createUser();
      const { team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id });
      await addMember({ teamId: team.id, userId: member.id, roleSlotId: roleSlots[0].id });
      await startTeam(team.id);
      return { owner, member, team };
    }

    it("CHECK rejects confirming yourself", async () => {
      const { owner, team } = await startedTeamWithTwoMembers();
      await expect(
        db.participationConfirmation.create({
          data: { teamId: team.id, confirmerId: owner.id, subjectId: owner.id, tookPart: true },
        }),
      ).rejects.toThrow(/ParticipationConfirmation_not_self_check|check constraint/i);
    });

    it("unique(teamId, confirmerId, subjectId) rejects a duplicate", async () => {
      const { owner, member, team } = await startedTeamWithTwoMembers();
      const data = { teamId: team.id, confirmerId: owner.id, subjectId: member.id, tookPart: true };
      await db.participationConfirmation.create({ data });
      await expect(db.participationConfirmation.create({ data: { ...data, tookPart: false } })).rejects.toMatchObject({
        code: "P2002",
      });
      // The other direction is a different row and is allowed.
      await expect(
        db.participationConfirmation.create({
          data: { teamId: team.id, confirmerId: member.id, subjectId: owner.id, tookPart: true },
        }),
      ).resolves.toBeTruthy();
    });
  });

  it("stores Idea.weekendDate as a DATE and skills/stack as arrays", async () => {
    const owner = await createUser({ skills: ["react", "go"] });
    const { idea } = await createIdeaWithTeam({
      ownerId: owner.id,
      weekendDate: new Date("2026-01-10T00:00:00Z"),
      stack: ["rust"],
    });
    const rows = await db.$queryRaw<Array<{ weekendDate: Date; kind: string }>>`
      SELECT "weekendDate", pg_typeof("weekendDate")::text AS kind FROM "Idea" WHERE id = ${idea.id}`;
    expect(rows[0].kind).toBe("date");
    expect(rows[0].weekendDate.toISOString()).toBe("2026-01-10T00:00:00.000Z");
    expect(await db.user.count({ where: { skills: { has: "go" } } })).toBe(1);
    expect(await db.idea.count({ where: { stack: { hasSome: ["rust", "elixir"] } } })).toBe(1);
  });
});
