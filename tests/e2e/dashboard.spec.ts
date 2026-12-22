import "dotenv/config";
import type { Page } from "@playwright/test";
import { expect, test, type Pool } from "./db";
import {
  SLOW,
  expectNoAxeViolations,
  expectNoHorizontalScroll,
  expectPageStructure,
  signInAs,
  uniqueUsername,
} from "./helpers";
import { signedInContext } from "./join-helpers";
import {
  completeProfile,
  seedJoinRequest,
  seedRoleSlot,
  seedTask,
  seedTeam,
  seedUser,
  upcomingSaturday,
  type SeededTeam,
  type SeededUser,
} from "./seed";

// Owner dashboard /dashboard (docs/FEATURES.md F-14). Data is seeded with plain SQL;
// every accept and decline goes through the dashboard UI and the existing server actions.
test.describe.configure({ timeout: 180_000 });

const PASSING = { status: "PASSED", mergedPrs: 40, contributions: 500 } as const;
const NARROW = { width: 320, height: 900 } as const;
const TITLE = /^My weekend · ShipWeekend$/;

function region(page: Page, name: string) {
  return page.getByRole("region", { name: new RegExp(`^${name}`) });
}

async function openDashboard(page: Page): Promise<void> {
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { level: 1, name: "My weekend" })).toBeVisible(SLOW);
}

/** A forming idea for the coming weekend (two open roles) with one pending request for Backend. */
async function seedIdeaWithRequest(db: Pool): Promise<{ owner: SeededUser; requester: SeededUser; team: SeededTeam }> {
  const owner = await seedUser(db, { prefix: "down", gate: PASSING });
  const requester = await seedUser(db, { prefix: "dreq", gate: PASSING });
  await completeProfile(db, owner.id, { skills: ["typescript"], level: "ADVANCED", timezone: "Europe/Berlin" });
  await completeProfile(db, requester.id, { skills: ["postgres", "go"], level: "ADVANCED", timezone: "Europe/Lisbon" });
  const team = await seedTeam(db, { members: [owner], status: "FORMING", weekendDate: upcomingSaturday() });
  await seedRoleSlot(db, team.ideaId, "Frontend", 0);
  const backend = await seedRoleSlot(db, team.ideaId, "Backend", 1);
  await seedJoinRequest(db, { ideaId: team.ideaId, roleSlotId: backend, userId: requester.id, message: "I can own the API." });
  return { owner, requester, team };
}

async function requestStatus(db: Pool, ideaId: string, userId: string): Promise<string | undefined> {
  const { rows } = await db.query<{ status: string }>(`SELECT status FROM "JoinRequest" WHERE "ideaId" = $1 AND "userId" = $2`, [
    ideaId,
    userId,
  ]);
  return rows[0]?.status;
}

test("signed out: /dashboard redirects to sign-in with callbackUrl, and the header has no Dashboard link", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/signin\?callbackUrl=%2Fdashboard$/, SLOW);
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Dashboard" })).toHaveCount(0);
});

test("a fresh user sees an empty state with an action in every section", async ({ page }) => {
  test.slow();
  // Land on the home page, then reach the dashboard through the header link.
  await signInAs(page, uniqueUsername("dfresh"), "PASSED", { callbackUrl: "/", timeout: SLOW.timeout });
  const navLink = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Dashboard" });
  await expect(navLink).toHaveAttribute("href", "/dashboard");
  await navLink.click();
  await expect(page).toHaveURL(/\/dashboard$/, SLOW);
  await expect(page.getByRole("heading", { level: 1, name: "My weekend" })).toBeVisible(SLOW);
  await expect(navLink).toHaveAttribute("aria-current", "page");

  const expectations: [string, string, string, string][] = [
    ["Pending requests", "No pending requests", "Post an idea", "/ideas/new"],
    ["My ideas", "You have not posted an idea yet", "Post an idea", "/ideas/new"],
    ["My teams", "You are not on a team yet", "Browse ideas", "/ideas"],
    ["My requests", "No requests waiting", "Browse ideas", "/ideas"],
  ];
  for (const [section, heading, action, href] of expectations) {
    const area = region(page, section);
    await expect(area.getByRole("heading", { level: 3, name: heading })).toBeVisible();
    await expect(area.getByRole("link", { name: action })).toHaveAttribute("href", href);
  }

  await expectPageStructure(page, TITLE);
  await expectNoAxeViolations(page, "/dashboard (empty)");
  await page.setViewportSize(NARROW);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolations(page, "/dashboard (empty, 320px)");
});

test("the owner accepts a pending request from the dashboard; it leaves the list and the idea shows 2 of 4", async ({
  page,
  db,
}) => {
  test.slow();
  const { owner, requester, team } = await seedIdeaWithRequest(db);
  await signInAs(page, owner.username, "PASSED", { callbackUrl: "/dashboard", timeout: SLOW.timeout });
  await openDashboard(page);

  const pending = region(page, "Pending requests");
  const item = pending.getByRole("listitem").filter({ hasText: `@${requester.username}` });
  await expect(item).toContainText("Backend");
  await expect(item).toContainText(team.title);
  await expect(item).toContainText("I can own the API.");
  await expect(item.getByTestId("requester-fit")).toContainText("for Backend");
  await expect(item.getByRole("link", { name: requester.username, exact: true })).toHaveAttribute(
    "href",
    `/u/${requester.username}`,
  );
  const ideas = region(page, "My ideas");
  const ideaItem = ideas.getByRole("listitem").filter({ hasText: team.title });
  await expect(ideaItem.getByTestId("idea-status")).toHaveText("Status: Open");
  await expect(ideaItem.getByTestId("idea-members")).toHaveText("1 of 4 members");
  await expect(ideaItem).toContainText("1 pending request");

  // Accessibility with real data, before acting.
  await expectPageStructure(page, TITLE);
  await expectNoAxeViolations(page, "/dashboard (owner)");
  await page.setViewportSize(NARROW);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolations(page, "/dashboard (owner, 320px)");

  await item.getByRole("button", { name: `Accept ${requester.username} as Backend on ${team.title}` }).click();
  await expect(pending.getByRole("status")).toHaveText(`Accepted ${requester.username} as Backend on ${team.title}.`, SLOW);
  await expect(item).toHaveCount(0, SLOW);
  await expect(pending.getByRole("heading", { level: 3, name: "No pending requests" })).toBeVisible();
  await expect(ideaItem.getByTestId("idea-members")).toHaveText("2 of 4 members", SLOW);
  expect(await requestStatus(db, team.ideaId, requester.id)).toBe("ACCEPTED");

  await page.goto(`/ideas/${team.ideaId}`);
  await expect(page.getByRole("region", { name: "Roles" })).toContainText("2 of 4 members", SLOW);
});

test("the owner declines a pending request from the dashboard", async ({ page, db }) => {
  test.slow();
  const { owner, requester, team } = await seedIdeaWithRequest(db);
  await signInAs(page, owner.username, "PASSED", { callbackUrl: "/dashboard", timeout: SLOW.timeout });
  await openDashboard(page);

  const pending = region(page, "Pending requests");
  const item = pending.getByRole("listitem").filter({ hasText: `@${requester.username}` });
  await item.getByRole("button", { name: `Decline ${requester.username} as Backend on ${team.title}` }).click();
  await expect(pending.getByRole("status")).toHaveText(`Declined ${requester.username} as Backend on ${team.title}.`, SLOW);
  await expect(item).toHaveCount(0, SLOW);
  expect(await requestStatus(db, team.ideaId, requester.id)).toBe("DECLINED");
  const ideaItem = region(page, "My ideas").getByRole("listitem").filter({ hasText: team.title });
  await expect(ideaItem.getByTestId("idea-members")).toHaveText("1 of 4 members");
  await expect(ideaItem).toContainText("No pending requests");
});

test("a member sees their teams, tasks done, their own pending request and the right next step", async ({ browser, db }) => {
  test.slow();
  const [owner, member, otherOwner] = await Promise.all([
    seedUser(db, { prefix: "dtown", gate: PASSING }),
    seedUser(db, { prefix: "dmem", gate: PASSING }),
    seedUser(db, { prefix: "dothr", gate: PASSING }),
  ]);
  const started = await seedTeam(db, { members: [owner, member], status: "STARTED", weekendDate: upcomingSaturday() });
  await seedTask(db, { teamId: started.teamId, title: "Schema", createdById: owner.id, done: true });
  await seedTask(db, { teamId: started.teamId, title: "Deploy", createdById: member.id });
  const forming = await seedTeam(db, { members: [otherOwner, member], status: "FORMING", weekendDate: upcomingSaturday() });
  const requested = await seedTeam(db, { members: [otherOwner], status: "FORMING", weekendDate: upcomingSaturday() });
  const slot = await seedRoleSlot(db, requested.ideaId, "Design", 0);
  await seedJoinRequest(db, { ideaId: requested.ideaId, roleSlotId: slot, userId: member.id });

  const { context, page } = await signedInContext(browser, member.username, "PASSED", "/dashboard");
  try {
    await openDashboard(page);
    const teams = region(page, "My teams");
    const startedItem = teams.getByRole("listitem").filter({ hasText: started.title });
    await expect(startedItem).toContainText("Building");
    await expect(startedItem).toContainText("You are Frontend");
    await expect(startedItem).toContainText("ship a working demo");
    await expect(startedItem.getByTestId("team-tasks")).toHaveText("1 of 2");
    await expect(startedItem.getByTestId("next-step")).toHaveText(
      `Next step: Submit the demo before Monday 00:00 UTC for ${started.title}`,
    );
    await expect(startedItem.getByRole("link", { name: /Submit the demo/ })).toHaveAttribute(
      "href",
      `/teams/${started.teamId}#team-demo-heading`,
    );

    const formingItem = teams.getByRole("listitem").filter({ hasText: forming.title });
    await expect(formingItem).toContainText("Forming");
    await expect(formingItem.getByTestId("next-step")).toHaveText("Next step: Waiting for the owner to start the team");

    const mine = region(page, "My requests");
    await expect(mine.getByRole("listitem").filter({ hasText: requested.title })).toContainText("Design");
    // A member is not an owner: no requests to decide, no ideas.
    await expect(region(page, "Pending requests").getByRole("heading", { name: "No pending requests" })).toBeVisible();
    await expect(region(page, "My ideas").getByRole("heading", { name: "You have not posted an idea yet" })).toBeVisible();

    await page.setViewportSize(NARROW);
    await expectNoHorizontalScroll(page);
    await expectNoAxeViolations(page, "/dashboard (member, 320px)");
  } finally {
    await context.close();
  }
});
