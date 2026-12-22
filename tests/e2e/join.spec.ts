import "dotenv/config";
import type { BrowserContext, Page } from "@playwright/test";
import { expect, test, type Pool } from "./db";
import { SLOW, expectNoHorizontalScroll, expectNoSeriousAxeViolations, signInAs } from "./helpers";
import {
  captureServerAction,
  captureServerActionWithoutSending,
  joinForm,
  ownerRequests,
  pendingRequest,
  replayServerAction,
  requestRole,
  roleRow,
  signedInContext,
} from "./join-helpers";
import { seedRoleSlot, seedTeam, seedUser, upcomingSaturday, type SeededTeam, type SeededUser } from "./seed";

// Join requests mounted on /ideas/[id] (feature 6 + integration part B).
// Ideas are seeded with plain SQL; every request, accept and decline goes through the UI
// or through a server action request captured from the UI and replayed by another user.
test.describe.configure({ timeout: 180_000 });

const PHONE = { width: 375, height: 812 };

test.beforeAll(async ({ request }) => {
  test.setTimeout(240_000);
  await request.get("/ideas/warmup-unknown-id", { timeout: 120_000 });
});

/** A FORMING team for an upcoming weekend: the owner plus two open roles (Frontend, Backend). */
async function seedOpenIdea(db: Pool): Promise<{ owner: SeededUser; team: SeededTeam }> {
  const owner = await seedUser(db, { prefix: "jown", gate: { status: "PASSED", mergedPrs: 42, contributions: 900 } });
  const team = await seedTeam(db, { members: [owner], status: "FORMING", weekendDate: upcomingSaturday() });
  await seedRoleSlot(db, team.ideaId, "Frontend", 0);
  await seedRoleSlot(db, team.ideaId, "Backend", 1);
  return { owner, team };
}

async function openIdea(page: Page, team: SeededTeam): Promise<void> {
  await page.goto(`/ideas/${team.ideaId}`);
  await expect(page.getByRole("heading", { level: 1, name: team.title })).toBeVisible(SLOW);
}

async function requestRows(db: Pool, ideaId: string, username: string) {
  const { rows } = await db.query<{ status: string }>(
    `SELECT r.status FROM "JoinRequest" r JOIN "User" u ON u.id = r."userId" WHERE r."ideaId" = $1 AND u.username = $2`,
    [ideaId, username],
  );
  return rows.map((row) => row.status);
}

async function memberCount(db: Pool, teamId: string): Promise<number> {
  const { rows } = await db.query<{ n: number; m: string }>(
    `SELECT t."memberCount" AS n, (SELECT count(*) FROM "TeamMember" WHERE "teamId" = t.id) AS m FROM "Team" t WHERE t.id = $1`,
    [teamId],
  );
  expect(Number(rows[0].m), "TeamMember rows match memberCount").toBe(rows[0].n);
  return rows[0].n;
}

async function closeAll(contexts: BrowserContext[]): Promise<void> {
  await Promise.all(contexts.map((context) => context.close()));
}

test("the owner has no join form; a forged request from the owner and a duplicate request are refused", async ({
  browser,
  db,
}) => {
  test.slow();
  const { owner, team } = await seedOpenIdea(db);
  const requester = await seedUser(db, { prefix: "jreq" });
  const contexts: BrowserContext[] = [];
  try {
    const r = await signedInContext(browser, requester.username, "PASSED", `/ideas/${team.ideaId}`);
    contexts.push(r.context);
    await openIdea(r.page, team);
    // The requester's real request, captured on the wire so it can be replayed.
    const sent = await captureServerAction(r.page, () => requestRole(r.page, "Frontend"));
    expect(await requestRows(db, team.ideaId, requester.username)).toEqual(["PENDING"]);

    const o = await signedInContext(browser, owner.username, "PASSED", `/ideas/${team.ideaId}`);
    contexts.push(o.context);
    await openIdea(o.page, team);
    await expect(joinForm(o.page)).toHaveCount(0);
    await expect(o.page.getByRole("button", { name: "Send request" })).toHaveCount(0);
    await expect(pendingRequest(o.page, requester.username)).toContainText("Frontend");

    // Owner replays the request action for their own idea (as a hand-made POST would).
    const ownerReply = await replayServerAction(o.context, sent);
    expect(ownerReply).toContain("You cannot request to join your own idea.");
    expect(await requestRows(db, team.ideaId, owner.username)).toEqual([]);

    // Duplicate: the form is gone for the requester, and replaying it is refused.
    await r.page.reload();
    await expect(r.page.getByRole("region", { name: "Your request" })).toContainText("Pending", SLOW);
    await expect(joinForm(r.page)).toHaveCount(0);
    const duplicateReply = await replayServerAction(r.context, sent);
    expect(duplicateReply).toContain("You have already requested to join this idea.");
    expect(await requestRows(db, team.ideaId, requester.username)).toEqual(["PENDING"]);
  } finally {
    await closeAll(contexts);
  }
});

test("the owner declines a request; the requester sees it was declined and cannot request again", async ({
  browser,
  db,
}) => {
  test.slow();
  const { owner, team } = await seedOpenIdea(db);
  const requester = await seedUser(db, { prefix: "jdec" });
  const contexts: BrowserContext[] = [];
  try {
    const r = await signedInContext(browser, requester.username, "PASSED", `/ideas/${team.ideaId}`);
    contexts.push(r.context);
    await openIdea(r.page, team);
    await requestRole(r.page, "Backend", "Happy to do the API.");

    const o = await signedInContext(browser, owner.username, "PASSED", `/ideas/${team.ideaId}`);
    contexts.push(o.context);
    await openIdea(o.page, team);
    const row = pendingRequest(o.page, requester.username);
    await expect(row).toContainText("Happy to do the API.");
    await row.getByRole("button", { name: `Decline ${requester.username}` }).click();
    await expect(row).toHaveCount(0, SLOW);
    await expect(ownerRequests(o.page).getByText("No pending requests")).toBeVisible();
    await expect(ownerRequests(o.page).getByText("Decided (1)")).toBeVisible();
    await expect(roleRow(o.page, "Backend")).toContainText("Open");
    expect(await requestRows(db, team.ideaId, requester.username)).toEqual(["DECLINED"]);
    expect(await memberCount(db, team.teamId)).toBe(1);

    await r.page.reload();
    const own = r.page.getByRole("region", { name: "Your request" });
    await expect(own).toContainText("Declined", SLOW);
    await expect(own).toContainText("You cannot request this idea again.");
    await expect(joinForm(r.page)).toHaveCount(0);
  } finally {
    await closeAll(contexts);
  }
});

test("a non-owner cannot accept (forged accept refused); the owner's accept shows on the idea and team pages", async ({
  browser,
  db,
}) => {
  test.slow();
  const { owner, team } = await seedOpenIdea(db);
  const requester = await seedUser(db, { prefix: "jacc" });
  const stranger = await seedUser(db, { prefix: "jstr" });
  const contexts: BrowserContext[] = [];
  try {
    const r = await signedInContext(browser, requester.username, "PASSED", `/ideas/${team.ideaId}`);
    contexts.push(r.context);
    await openIdea(r.page, team);
    await requestRole(r.page, "Frontend");

    // The owner's Accept click is captured and stopped before it reaches the server.
    const o = await signedInContext(browser, owner.username, "PASSED", `/ideas/${team.ideaId}`);
    contexts.push(o.context);
    await openIdea(o.page, team);
    const accept = pendingRequest(o.page, requester.username).getByRole("button", { name: /^Accept / });
    const forged = await captureServerActionWithoutSending(o.page, () => accept.click());

    // The requester (accepting their own request) and a stranger replay it.
    const s = await signedInContext(browser, stranger.username, "PASSED", `/ideas/${team.ideaId}`);
    contexts.push(s.context);
    for (const context of [r.context, s.context]) {
      expect(await replayServerAction(context, forged)).toContain("Only the idea owner can accept requests.");
    }
    expect(await requestRows(db, team.ideaId, requester.username)).toEqual(["PENDING"]);
    expect(await memberCount(db, team.teamId)).toBe(1);

    // The real accept.
    await openIdea(o.page, team);
    await pendingRequest(o.page, requester.username).getByRole("button", { name: /^Accept / }).click();
    await expect(pendingRequest(o.page, requester.username)).toHaveCount(0, SLOW);
    await expect(roleRow(o.page, "Frontend")).toContainText(requester.username);
    await expect(roleRow(o.page, "Frontend")).toContainText("Filled");
    await expect(o.page.getByText("2 of 4 members")).toBeVisible();
    expect(await memberCount(db, team.teamId)).toBe(2);

    // The new member sees no join form; a visitor sees only the open role; the team page lists them.
    await r.page.reload();
    await expect(roleRow(r.page, "Frontend")).toContainText(requester.username, SLOW);
    await expect(joinForm(r.page)).toHaveCount(0);
    await s.page.reload();
    await expect(joinForm(s.page).getByRole("radio")).toHaveCount(1, SLOW);
    await expect(joinForm(s.page).getByRole("radio", { name: "Backend" })).toBeVisible();
    await s.page.goto(`/teams/${team.teamId}`);
    await expect(s.page.getByRole("region", { name: /Members/ })).toContainText(requester.username, SLOW);
  } finally {
    await closeAll(contexts);
  }
});

test("a full team of four shows that it is full and offers no form", async ({ page, db }) => {
  test.slow();
  const members = [
    await seedUser(db, { prefix: "jf0" }),
    await seedUser(db, { prefix: "jf1" }),
    await seedUser(db, { prefix: "jf2" }),
    await seedUser(db, { prefix: "jf3" }),
  ];
  const team = await seedTeam(db, { members, status: "FORMING", weekendDate: upcomingSaturday() });
  const visitor = await seedUser(db, { prefix: "jfv" });

  await page.goto(`/signin?callbackUrl=${encodeURIComponent(`/ideas/${team.ideaId}`)}`);
  await signInAs(page, visitor.username, "PASSED", { timeout: SLOW.timeout });
  await openIdea(page, team);
  await expect(page.getByText("4 of 4 members")).toBeVisible();
  await expect(page.getByRole("region", { name: "Not taking requests" })).toContainText("This team is full.");
  await expect(joinForm(page)).toHaveCount(0);
});

test("idea page: no serious axe violations and no horizontal scroll at 375px (visitor, requester, owner)", async ({
  page,
  browser,
  db,
}) => {
  test.slow();
  const { owner, team } = await seedOpenIdea(db);
  const requester = await seedUser(db, { prefix: "jaxe" });
  await page.setViewportSize(PHONE);

  // Signed out.
  await openIdea(page, team);
  await expect(page.getByRole("link", { name: "Sign in to request" })).toBeVisible();
  await expectNoSeriousAxeViolations(page);
  await expectNoHorizontalScroll(page);

  const contexts: BrowserContext[] = [];
  try {
    // Requester: the form, then an error state (no role chosen), then the sent state.
    const r = await signedInContext(browser, requester.username, "PASSED", `/ideas/${team.ideaId}`);
    contexts.push(r.context);
    await r.page.setViewportSize(PHONE);
    await openIdea(r.page, team);
    await expect(joinForm(r.page)).toBeVisible();
    await expectNoSeriousAxeViolations(r.page);
    await expectNoHorizontalScroll(r.page);
    await joinForm(r.page).getByRole("button", { name: "Send request" }).click();
    await expect(joinForm(r.page).getByText("Choose a role.")).toBeVisible(SLOW);
    await expectNoSeriousAxeViolations(r.page);
    await requestRole(r.page, "Frontend");
    await r.page.reload();
    await expect(r.page.getByRole("region", { name: "Your request" })).toBeVisible(SLOW);
    await expectNoSeriousAxeViolations(r.page);
    await expectNoHorizontalScroll(r.page);

    // Owner: the pending request with Accept / Decline, reachable by keyboard.
    const o = await signedInContext(browser, owner.username, "PASSED", `/ideas/${team.ideaId}`);
    contexts.push(o.context);
    await o.page.setViewportSize(PHONE);
    await openIdea(o.page, team);
    const accept = pendingRequest(o.page, requester.username).getByRole("button", { name: /^Accept / });
    await expect(accept).toBeVisible();
    await accept.focus();
    await expect(accept).toBeFocused();
    await o.page.keyboard.press("Tab");
    await expect(pendingRequest(o.page, requester.username).getByRole("button", { name: /^Decline / })).toBeFocused();
    await expectNoSeriousAxeViolations(o.page);
    await expectNoHorizontalScroll(o.page);
  } finally {
    await closeAll(contexts);
  }
});
