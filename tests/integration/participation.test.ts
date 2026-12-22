import { beforeEach, describe, expect, it } from "vitest";
import { weekendEnd } from "@/lib/dates";
import { db } from "@/server/db";
import { getConfirmationState } from "@/server/queries/participation";
import { confirmParticipation } from "@/server/services/participation";
import { resetDb } from "../setup/reset-db";
import { addMember, createIdeaWithTeam, createUser, startTeam, testDeps } from "../factories";

beforeEach(resetDb);

const SATURDAY = new Date("2026-01-10T00:00:00.000Z");
const AFTER_WEEKEND = new Date("2026-01-12T09:00:00.000Z");
const DURING_WEEKEND = new Date("2026-01-11T18:00:00.000Z");

/** A started 3-person team (owner + 2) whose weekend is SATURDAY. */
async function startedTeam(options: { start?: boolean } = {}) {
  const owner = await createUser({ name: "Olivia Owner" });
  const b = await createUser({ name: "Ben Builder" });
  const c = await createUser({ name: "Cara Coder" });
  const { team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id, weekendDate: SATURDAY });
  await addMember({ teamId: team.id, userId: b.id, roleSlotId: roleSlots[0].id });
  await addMember({ teamId: team.id, userId: c.id, roleSlotId: roleSlots[1].id });
  if (options.start !== false) await startTeam(team.id);
  return { team, owner, b, c };
}

const after = () => testDeps({ now: AFTER_WEEKEND });

describe("confirmParticipation", () => {
  it("records 'took part' (happy path, yes)", async () => {
    const { team, owner, b } = await startedTeam();
    const result = await confirmParticipation(owner.id, { teamId: team.id, subjectId: b.id, tookPart: true }, after());
    expect(result).toMatchObject({ ok: true, data: { teamId: team.id, subjectId: b.id, tookPart: true } });
    const rows = await db.participationConfirmation.findMany({ where: { teamId: team.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ confirmerId: owner.id, subjectId: b.id, tookPart: true });
  });

  it("records 'did not take part' (happy path, no) on a SHIPPED team", async () => {
    const { team, b, c } = await startedTeam();
    await db.team.update({ where: { id: team.id }, data: { status: "SHIPPED", shippedAt: DURING_WEEKEND } });
    const result = await confirmParticipation(b.id, { teamId: team.id, subjectId: c.id, tookPart: false }, after());
    expect(result).toMatchObject({ ok: true, data: { tookPart: false } });
    expect(await db.participationConfirmation.count({ where: { confirmerId: b.id, subjectId: c.id, tookPart: false } })).toBe(1);
  });

  it("opens exactly at Monday 00:00 UTC", async () => {
    const { team, owner, b } = await startedTeam();
    const end = weekendEnd(SATURDAY);
    const justBefore = await confirmParticipation(
      owner.id,
      { teamId: team.id, subjectId: b.id, tookPart: true },
      testDeps({ now: new Date(end.getTime() - 1) }),
    );
    expect(justBefore).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
    const atEnd = await confirmParticipation(owner.id, { teamId: team.id, subjectId: b.id, tookPart: true }, testDeps({ now: end }));
    expect(atEnd.ok).toBe(true);
  });

  it("rejects self-confirmation with a typed error and writes nothing", async () => {
    const { team, b } = await startedTeam();
    const result = await confirmParticipation(b.id, { teamId: team.id, subjectId: b.id, tookPart: true }, after());
    expect(result).toEqual({
      ok: false,
      error: { code: "RULE_VIOLATION", message: "You cannot confirm your own participation." },
    });
    expect(await db.participationConfirmation.count()).toBe(0);
  });

  it("DB CHECK rejects a direct self-confirmation insert", async () => {
    const { team, b } = await startedTeam();
    await expect(
      db.participationConfirmation.create({ data: { teamId: team.id, confirmerId: b.id, subjectId: b.id, tookPart: true } }),
    ).rejects.toThrow(/ParticipationConfirmation_not_self_check|check constraint/i);
    expect(await db.participationConfirmation.count()).toBe(0);
  });

  it("second confirmation for the same teammate → CONFLICT, row count stays 1", async () => {
    const { team, owner, b } = await startedTeam();
    const input = { teamId: team.id, subjectId: b.id, tookPart: true };
    expect((await confirmParticipation(owner.id, input, after())).ok).toBe(true);
    const second = await confirmParticipation(owner.id, { ...input, tookPart: false }, after());
    expect(second).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    const rows = await db.participationConfirmation.findMany({ where: { teamId: team.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0].tookPart).toBe(true);
  });

  it("two simultaneous confirmations → exactly one success, one CONFLICT, nothing thrown", async () => {
    const { team, owner, b } = await startedTeam();
    const input = { teamId: team.id, subjectId: b.id, tookPart: true };
    const results = await Promise.all([
      confirmParticipation(owner.id, input, after()),
      confirmParticipation(owner.id, input, after()),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toEqual([
      { ok: false, error: { code: "CONFLICT", message: "You have already answered for this teammate." } },
    ]);
    expect(await db.participationConfirmation.count()).toBe(1);
  });

  it("a user who is not on any team → FORBIDDEN, nothing written", async () => {
    const { team, b } = await startedTeam();
    const outsider = await createUser();
    const result = await confirmParticipation(outsider.id, { teamId: team.id, subjectId: b.id, tookPart: false }, after());
    expect(result).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    expect(await db.participationConfirmation.count()).toBe(0);
  });

  it("a member of a different team → FORBIDDEN, nothing written", async () => {
    const { team, b } = await startedTeam();
    const otherOwner = await createUser();
    const other = await createIdeaWithTeam({ ownerId: otherOwner.id, weekendDate: SATURDAY });
    await startTeam(other.team.id);
    const result = await confirmParticipation(otherOwner.id, { teamId: team.id, subjectId: b.id, tookPart: false }, after());
    expect(result).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    expect(await db.participationConfirmation.count()).toBe(0);
  });

  it("subject not on the team → RULE_VIOLATION, nothing written", async () => {
    const { team, owner } = await startedTeam();
    const stranger = await createUser();
    const result = await confirmParticipation(owner.id, { teamId: team.id, subjectId: stranger.id, tookPart: true }, after());
    expect(result).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION", message: "That person is not a member of this team." } });
    expect(await db.participationConfirmation.count()).toBe(0);
  });

  it("before the weekend ends → RULE_VIOLATION", async () => {
    const { team, owner, b } = await startedTeam();
    const result = await confirmParticipation(
      owner.id,
      { teamId: team.id, subjectId: b.id, tookPart: true },
      testDeps({ now: DURING_WEEKEND }),
    );
    expect(result).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION", message: expect.stringMatching(/weekend is over/) } });
    expect(await db.participationConfirmation.count()).toBe(0);
  });

  it("team that never started → RULE_VIOLATION even after the weekend", async () => {
    const { team, owner, b } = await startedTeam({ start: false });
    const result = await confirmParticipation(owner.id, { teamId: team.id, subjectId: b.id, tookPart: true }, after());
    expect(result).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION", message: expect.stringMatching(/never started/) } });
    expect(await db.participationConfirmation.count()).toBe(0);
  });

  it("unknown team → NOT_FOUND", async () => {
    const user = await createUser();
    const result = await confirmParticipation(user.id, { teamId: "no-such-team", subjectId: "x", tookPart: true }, after());
    expect(result).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
  });

  it("invalid input → VALIDATION with field errors", async () => {
    const user = await createUser();
    const result = await confirmParticipation(user.id, { teamId: "", subjectId: "x", tookPart: "maybe" }, after());
    expect(result).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    if (!result.ok) expect(Object.keys(result.error.fieldErrors ?? {})).toEqual(expect.arrayContaining(["teamId", "tookPart"]));
  });
});

describe("getConfirmationState", () => {
  it("returns null for an unknown team", async () => {
    expect(await getConfirmationState("missing", null, after())).toBeNull();
  });

  it("non-members and signed-out viewers see nothing to confirm", async () => {
    const { team } = await startedTeam();
    const outsider = await createUser();
    for (const viewerId of [null, outsider.id]) {
      expect(await getConfirmationState(team.id, viewerId, after())).toMatchObject({
        isMember: false,
        open: false,
        closedReason: "NOT_MEMBER",
        teammates: [],
      });
    }
  });

  it("during the weekend: member sees teammates, closed with WEEKEND_NOT_OVER and opensAt Monday", async () => {
    const { team, owner } = await startedTeam();
    const state = await getConfirmationState(team.id, owner.id, testDeps({ now: DURING_WEEKEND }));
    expect(state).toMatchObject({
      isMember: true,
      open: false,
      closedReason: "WEEKEND_NOT_OVER",
      opensAt: new Date("2026-01-12T00:00:00.000Z"),
    });
    expect(state?.teammates.map((t) => t.displayName)).toEqual(["Ben Builder", "Cara Coder"]);
  });

  it("never-started team → NOT_STARTED", async () => {
    const { team, owner } = await startedTeam({ start: false });
    expect(await getConfirmationState(team.id, owner.id, after())).toMatchObject({ open: false, closedReason: "NOT_STARTED" });
  });

  it("forming team: weekendOver tells the card whether the team can still start", async () => {
    const { team, owner } = await startedTeam({ start: false });
    const before = await getConfirmationState(team.id, owner.id, testDeps({ now: DURING_WEEKEND }));
    expect(before).toMatchObject({ closedReason: "NOT_STARTED", weekendOver: false });
    expect(await getConfirmationState(team.id, owner.id, after())).toMatchObject({ closedReason: "NOT_STARTED", weekendOver: true });
  });

  it("after the weekend: open, other teammates only, with the viewer's recorded answers", async () => {
    const { team, owner, b, c } = await startedTeam();
    await confirmParticipation(owner.id, { teamId: team.id, subjectId: c.id, tookPart: false }, after());
    // Someone else's answer must not show as the viewer's.
    await confirmParticipation(b.id, { teamId: team.id, subjectId: owner.id, tookPart: true }, after());
    const state = await getConfirmationState(team.id, owner.id, after());
    expect(state).toMatchObject({ isMember: true, open: true, closedReason: null });
    expect(state?.teammates).toEqual([
      { userId: b.id, displayName: "Ben Builder", username: b.username, answer: null },
      { userId: c.id, displayName: "Cara Coder", username: c.username, answer: false },
    ]);
  });
});
