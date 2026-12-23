/**
 * F-18: rescheduleIdea moves a missed idea to the coming Saturday. Owner only, idea
 * OPEN, team FORMING, weekend over; under the Team row lock; members and pending
 * requests are kept; one IDEA_RESCHEDULED notification per member and per pending
 * requester (never the owner), in the same transaction.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { weekendEnd } from "@/lib/dates";
import { db } from "@/server/db";
import { listOpenIdeas } from "@/server/queries/ideas";
import { getNotificationsPage } from "@/server/queries/notifications";
import { EMPTY_FILTERS } from "@/lib/ideas-filters";
import { acceptRequest, requestToJoin } from "@/server/services/join-requests";
import { rescheduleIdea } from "@/server/services/reschedule";
import { startTeam } from "@/server/services/teams";
import { resetDb } from "../setup/reset-db";
import {
  addMember,
  createDemo,
  createIdeaWithTeam,
  createJoinRequest,
  createUser,
  startTeam as markStarted,
  testDeps,
} from "../factories";

beforeEach(resetDb);

// Weekend of Saturday 2026-01-10 ends Monday 2026-01-12 00:00 UTC.
const SATURDAY = new Date("2026-01-10T00:00:00.000Z");
const END_MS = weekendEnd(SATURDAY).getTime();
const JUST_AFTER = new Date(END_MS + 1);
const JUST_BEFORE = new Date(END_MS - 1);
// Tuesday 2026-01-13: the coming Saturday is 2026-01-17.
const TUESDAY = new Date("2026-01-13T10:00:00.000Z");
const NEXT_SATURDAY = new Date("2026-01-17T00:00:00.000Z");

/** Owner + one member (Frontend) + one pending (Backend) + one declined (Backend) on a missed idea. */
async function missedWorld() {
  const owner = await createUser({ name: "Olive Owner" });
  const member = await createUser();
  const pending = await createUser();
  const declined = await createUser();
  const created = await createIdeaWithTeam({
    ownerId: owner.id,
    weekendDate: SATURDAY,
    roles: ["Frontend", "Backend", "Design"],
    title: "Tiny tracker",
  });
  const [frontend, backend] = created.roleSlots;
  await addMember({ teamId: created.team.id, userId: member.id, roleSlotId: frontend!.id });
  const pendingRequest = await createJoinRequest({ ideaId: created.idea.id, roleSlotId: backend!.id, userId: pending.id });
  await createJoinRequest({ ideaId: created.idea.id, roleSlotId: backend!.id, userId: declined.id, status: "DECLINED" });
  return { owner, member, pending, declined, pendingRequest, ...created };
}

async function weekendOf(ideaId: string): Promise<Date> {
  return (await db.idea.findUniqueOrThrow({ where: { id: ideaId } })).weekendDate;
}

describe("rescheduleIdea refusals", () => {
  it("validates the input", async () => {
    const { owner } = await missedWorld();
    const result = await rescheduleIdea(owner.id, { ideaId: "" }, testDeps({ now: TUESDAY }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("VALIDATION");
    const missing = await rescheduleIdea(owner.id, {}, testDeps({ now: TUESDAY }));
    expect(missing.ok).toBe(false);
  });

  it("answers NOT_FOUND for an idea that does not exist", async () => {
    const owner = await createUser();
    const result = await rescheduleIdea(owner.id, { ideaId: "no-such-idea" }, testDeps({ now: TUESDAY }));
    expect(result).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
  });

  it("refuses a non-owner, including a member, and changes nothing", async () => {
    const { member, pending, idea } = await missedWorld();
    for (const actor of [member, pending]) {
      const result = await rescheduleIdea(actor.id, { ideaId: idea.id }, testDeps({ now: TUESDAY }));
      expect(result).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    }
    expect(await weekendOf(idea.id)).toEqual(SATURDAY);
    expect(await db.notification.count()).toBe(0);
  });

  it("refuses a started team and a shipped team (D-018: the record is fixed after start)", async () => {
    const { owner, idea, team } = await missedWorld();
    await markStarted(team.id);
    const started = await rescheduleIdea(owner.id, { ideaId: idea.id }, testDeps({ now: TUESDAY }));
    expect(started).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });

    await createDemo({ teamId: team.id, submittedById: owner.id, markShipped: true });
    const shipped = await rescheduleIdea(owner.id, { ideaId: idea.id }, testDeps({ now: TUESDAY }));
    expect(shipped).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
    expect(await weekendOf(idea.id)).toEqual(SATURDAY);
  });

  it("refuses a closed idea", async () => {
    const owner = await createUser();
    const { idea } = await createIdeaWithTeam({ ownerId: owner.id, weekendDate: SATURDAY, status: "CLOSED" });
    const result = await rescheduleIdea(owner.id, { ideaId: idea.id }, testDeps({ now: TUESDAY }));
    expect(result).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
    expect(await weekendOf(idea.id)).toEqual(SATURDAY);
  });

  it("refuses while the weekend is not over, one millisecond before the end", async () => {
    const { owner, idea } = await missedWorld();
    const result = await rescheduleIdea(owner.id, { ideaId: idea.id }, testDeps({ now: JUST_BEFORE }));
    expect(result).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
    expect(await weekendOf(idea.id)).toEqual(SATURDAY);
    expect(await db.notification.count()).toBe(0);
  });
});

describe("rescheduleIdea success", () => {
  it("moves the date to the coming Saturday and keeps members and every request", async () => {
    const { owner, idea, team, member } = await missedWorld();
    const requestsBefore = await db.joinRequest.findMany({ orderBy: { id: "asc" } });

    const result = await rescheduleIdea(owner.id, { ideaId: idea.id }, testDeps({ now: TUESDAY }));

    expect(result).toEqual({ ok: true, data: { ideaId: idea.id, teamId: team.id, weekendDate: NEXT_SATURDAY } });
    expect(await weekendOf(idea.id)).toEqual(NEXT_SATURDAY);
    const members = await db.teamMember.findMany({ where: { teamId: team.id }, select: { userId: true } });
    expect(members.map((row) => row.userId).sort()).toEqual([owner.id, member.id].sort());
    expect((await db.team.findUniqueOrThrow({ where: { id: team.id } })).status).toBe("FORMING");
    expect(await db.joinRequest.findMany({ orderBy: { id: "asc" } })).toEqual(requestsBefore);
  });

  it("works one millisecond after the weekend ends", async () => {
    const { owner, idea } = await missedWorld();
    const result = await rescheduleIdea(owner.id, { ideaId: idea.id }, testDeps({ now: JUST_AFTER }));
    expect(result.ok).toBe(true);
    expect(await weekendOf(idea.id)).toEqual(NEXT_SATURDAY);
  });

  it("notifies each member and each pending requester once, never the owner or a declined requester", async () => {
    const { owner, member, pending, idea, team } = await missedWorld();

    await rescheduleIdea(owner.id, { ideaId: idea.id }, testDeps({ now: TUESDAY }));

    const rows = await db.notification.findMany({ orderBy: { userId: "asc" } });
    expect(rows.map((row) => row.userId).sort()).toEqual([member.id, pending.id].sort());
    for (const row of rows) {
      expect(row).toMatchObject({ type: "IDEA_RESCHEDULED", actorId: owner.id, ideaId: idea.id, teamId: team.id, createdAt: TUESDAY });
    }
  });

  it("the member's notification reads 'moved … to Sat 17 Jan 2026' and links to the idea", async () => {
    const { owner, member, idea } = await missedWorld();
    await rescheduleIdea(owner.id, { ideaId: idea.id }, testDeps({ now: TUESDAY }));

    const page = await getNotificationsPage(member.id, 1);

    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      type: "IDEA_RESCHEDULED",
      text: "Olive Owner moved “Tiny tracker” to Sat 17 Jan 2026.",
      href: `/ideas/${idea.id}`,
      unread: true,
    });
  });

  it("brings the idea back to browse, and request, accept and start work again", async () => {
    const { owner, pendingRequest, idea, team, roleSlots } = await missedWorld();
    await rescheduleIdea(owner.id, { ideaId: idea.id }, testDeps({ now: TUESDAY }));
    const deps = testDeps({ now: TUESDAY });

    const browse = await listOpenIdeas(EMPTY_FILTERS, deps);
    expect(browse.items.map((item) => item.id)).toContain(idea.id);

    const newcomer = await createUser();
    const requested = await requestToJoin(newcomer.id, { ideaId: idea.id, roleSlotId: roleSlots[2]!.id }, deps);
    expect(requested.ok).toBe(true);
    const accepted = await acceptRequest(owner.id, pendingRequest.id, deps);
    expect(accepted.ok).toBe(true);
    await db.team.update({ where: { id: team.id }, data: { goal: "Ship a small demo" } });
    const started = await startTeam(owner.id, { teamId: team.id }, deps);
    expect(started.ok).toBe(true);
  });

  it("two reschedules at the same moment move the date once and notify once", async () => {
    const { owner, idea } = await missedWorld();
    const deps = testDeps({ now: TUESDAY });

    const results = await Promise.all([
      rescheduleIdea(owner.id, { ideaId: idea.id }, deps),
      rescheduleIdea(owner.id, { ideaId: idea.id }, deps),
    ]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    const refused = results.find((result) => !result.ok);
    expect(refused && !refused.ok ? refused.error.code : null).toMatch(/^(RULE_VIOLATION|CONFLICT)$/);
    expect(await weekendOf(idea.id)).toEqual(NEXT_SATURDAY);
    expect(await db.notification.count()).toBe(2);
  });

  it("a second reschedule after the first is refused: the new weekend is not over", async () => {
    const { owner, idea } = await missedWorld();
    await rescheduleIdea(owner.id, { ideaId: idea.id }, testDeps({ now: TUESDAY }));
    const again = await rescheduleIdea(owner.id, { ideaId: idea.id }, testDeps({ now: TUESDAY }));
    expect(again).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
    expect(await weekendOf(idea.id)).toEqual(NEXT_SATURDAY);
  });
});
