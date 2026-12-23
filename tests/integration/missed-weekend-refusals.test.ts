/**
 * F-18: an idea whose weekend is over while its team is still FORMING is "missed".
 * Request, accept and start are refused with WEEKEND_OVER from Monday 00:00 UTC on
 * (checked under the Team row lock with deps.now()), and the idea leaves browse and
 * the home page strip. Its own page shows no request form.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { weekendEnd } from "@/lib/dates";
import { db } from "@/server/db";
import { getDashboard } from "@/server/queries/dashboard";
import { listOpenIdeas } from "@/server/queries/ideas";
import { getJoinSectionData } from "@/server/queries/join-requests";
import { EMPTY_FILTERS } from "@/lib/ideas-filters";
import { acceptRequest, requestToJoin } from "@/server/services/join-requests";
import { startTeam } from "@/server/services/teams";
import { resetDb } from "../setup/reset-db";
import { addMember, createIdeaWithTeam, createJoinRequest, createUser, testDeps } from "../factories";

beforeEach(resetDb);

// Weekend of Saturday 2026-01-10 (the factory default): it ends Monday 2026-01-12 00:00 UTC.
const SATURDAY = new Date("2026-01-10T00:00:00.000Z");
const END_MS = weekendEnd(SATURDAY).getTime();
const JUST_BEFORE = new Date(END_MS - 1);
const JUST_AFTER = new Date(END_MS + 1);
const AT_END = new Date(END_MS);

async function world() {
  const owner = await createUser();
  const requester = await createUser();
  const created = await createIdeaWithTeam({ ownerId: owner.id, weekendDate: SATURDAY, roles: ["Frontend", "Backend"] });
  return { owner, requester, ...created };
}

function expectWeekendOver(result: { ok: boolean; error?: { code: string; message: string } }) {
  expect(result.ok).toBe(false);
  expect(result.error?.code).toBe("WEEKEND_OVER");
  expect(result.error?.message).toMatch(/weekend has passed/i);
}

describe("requestToJoin on a missed idea", () => {
  it("is refused one millisecond after the weekend ends, and exactly at the end", async () => {
    const { requester, idea, roleSlots } = await world();
    for (const now of [AT_END, JUST_AFTER]) {
      const result = await requestToJoin(requester.id, { ideaId: idea.id, roleSlotId: roleSlots[0]!.id }, testDeps({ now }));
      expectWeekendOver(result);
    }
    expect(await db.joinRequest.count()).toBe(0);
    expect(await db.notification.count()).toBe(0);
  });

  it("is allowed one millisecond before the weekend ends", async () => {
    const { requester, idea, roleSlots } = await world();
    const result = await requestToJoin(
      requester.id,
      { ideaId: idea.id, roleSlotId: roleSlots[0]!.id },
      testDeps({ now: JUST_BEFORE }),
    );
    expect(result.ok).toBe(true);
  });
});

describe("acceptRequest on a missed idea", () => {
  it("is refused one millisecond after the weekend ends and adds nobody", async () => {
    const { owner, requester, idea, roleSlots, team } = await world();
    const request = await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[0]!.id, userId: requester.id });

    expectWeekendOver(await acceptRequest(owner.id, request.id, testDeps({ now: JUST_AFTER })));

    expect(await db.teamMember.count({ where: { teamId: team.id } })).toBe(1);
    expect((await db.joinRequest.findUniqueOrThrow({ where: { id: request.id } })).status).toBe("PENDING");
    expect((await db.team.findUniqueOrThrow({ where: { id: team.id } })).memberCount).toBe(1);
  });

  it("is allowed one millisecond before the weekend ends", async () => {
    const { owner, requester, idea, roleSlots } = await world();
    const request = await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[0]!.id, userId: requester.id });
    const result = await acceptRequest(owner.id, request.id, testDeps({ now: JUST_BEFORE }));
    expect(result.ok).toBe(true);
  });
});

describe("startTeam on a missed idea", () => {
  it("is refused one millisecond after the weekend ends and the team stays FORMING", async () => {
    const { owner, team } = await world();
    await db.team.update({ where: { id: team.id }, data: { goal: "Ship a small demo" } });

    expectWeekendOver(await startTeam(owner.id, { teamId: team.id }, testDeps({ now: JUST_AFTER })));

    const after = await db.team.findUniqueOrThrow({ where: { id: team.id } });
    expect(after.status).toBe("FORMING");
    expect(after.startedAt).toBeNull();
  });

  it("is allowed one millisecond before the weekend ends", async () => {
    const { owner, team } = await world();
    await db.team.update({ where: { id: team.id }, data: { goal: "Ship a small demo" } });
    const result = await startTeam(owner.id, { teamId: team.id }, testDeps({ now: JUST_BEFORE }));
    expect(result.ok).toBe(true);
  });
});

describe("browse, home strip and idea page for a missed idea", () => {
  it("leaves the missed idea out of /ideas and the home page's open ideas, keeps an upcoming one", async () => {
    const owner = await createUser();
    const missed = await createIdeaWithTeam({ ownerId: owner.id, weekendDate: SATURDAY, title: "Missed idea" });
    const upcoming = await createIdeaWithTeam({
      ownerId: owner.id,
      weekendDate: new Date("2026-01-17T00:00:00.000Z"),
      title: "Upcoming idea",
    });

    const page = await listOpenIdeas(EMPTY_FILTERS, testDeps({ now: JUST_AFTER }));

    expect(page.items.map((item) => item.id)).toEqual([upcoming.idea.id]);
    expect(page.total).toBe(1);
    expect(page.items.some((item) => item.id === missed.idea.id)).toBe(false);
  });

  it("the join section of a missed idea gives a reason and so shows no request form", async () => {
    const { idea } = await world();

    const before = await getJoinSectionData(idea.id, JUST_BEFORE);
    const after = await getJoinSectionData(idea.id, JUST_AFTER);

    expect(before?.closedReason).toBeNull();
    expect(after?.closedReason).toMatch(/weekend has passed/i);
  });

  it("the dashboard offers the owner the move and the next step for a missed idea", async () => {
    const { owner, requester, roleSlots, team, idea } = await world();
    await addMember({ teamId: team.id, userId: requester.id, roleSlotId: roleSlots[0]!.id });

    const ownerView = await getDashboard(owner.id, testDeps({ now: JUST_AFTER }));
    const memberView = await getDashboard(requester.id, testDeps({ now: JUST_AFTER }));
    const beforeView = await getDashboard(owner.id, testDeps({ now: JUST_BEFORE }));

    expect(ownerView.ideas.items[0]).toMatchObject({ id: idea.id, canReschedule: true });
    expect(ownerView.teams.items[0]?.next).toEqual({
      sentence: "Move it to the next weekend or close it",
      href: `/ideas/${idea.id}#owner-controls-title`,
    });
    expect(memberView.teams.items[0]?.next.sentence).toBe("The weekend is over and the team never started");
    expect(beforeView.ideas.items[0]?.canReschedule).toBe(false);
  });
});
