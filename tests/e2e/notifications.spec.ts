import "dotenv/config";
import type { BrowserContext, Page } from "@playwright/test";
import { expect, test } from "./db";
import {
  SLOW,
  expectNoAxeViolations,
  expectNoHorizontalScroll,
  expectPageStructure,
  signInAs,
  uniqueUsername,
} from "./helpers";
import { pendingRequest, requestRole, signedInContext } from "./join-helpers";
import { seedJoinRequest, seedNotification, seedRoleSlot, seedTeam, seedUser, upcomingSaturday } from "./seed";

// F-13 in-app notifications: the header bell and /notifications (docs/FEATURES.md).
// Requests and accepts go through the UI; the notification rows they create are the app's own.
test.describe.configure({ timeout: 180_000 });

const PASSING = { status: "PASSED", mergedPrs: 42, contributions: 900 } as const;
const NARROWEST = { width: 320, height: 800 };
const TITLE = /^Notifications · ShipWeekend$/;

test.beforeAll(async ({ request }) => {
  test.setTimeout(240_000);
  await request.get("/notifications", { timeout: 120_000, maxRedirects: 0 });
});

function bell(page: Page) {
  return page.getByRole("banner").getByRole("link", { name: /^Notifications, / });
}

function notificationList(page: Page) {
  return page.getByRole("list", { name: "Notifications" });
}

function item(page: Page, text: string | RegExp) {
  return notificationList(page).getByRole("listitem").filter({ hasText: text });
}

async function openNotifications(page: Page): Promise<void> {
  await page.goto("/notifications");
  await expect(page.getByRole("heading", { level: 1, name: "Notifications" })).toBeVisible(SLOW);
}

/** Structure, axe and no sideways scroll at the project's width and at 320 px. */
async function audit(page: Page): Promise<void> {
  await expectPageStructure(page, TITLE);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolations(page);
  const original = page.viewportSize();
  await page.setViewportSize(NARROWEST);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolations(page, `${page.url()} at 320px`);
  if (original) await page.setViewportSize(original);
}

test("owner is told about a request, follows it, marks it read; the requester is told about the accept", async ({
  browser,
  db,
}) => {
  test.slow();
  const owner = await seedUser(db, { prefix: "nown", gate: PASSING });
  const requester = await seedUser(db, { prefix: "nreq", gate: PASSING });
  const other = await seedUser(db, { prefix: "noth", gate: PASSING });
  const team = await seedTeam(db, { members: [owner], status: "FORMING", weekendDate: upcomingSaturday() });
  await seedRoleSlot(db, team.ideaId, "Frontend", 0);
  const backend = await seedRoleSlot(db, team.ideaId, "Backend", 1);
  // An earlier request (seeded with its notification) so there are two unread rows.
  await seedJoinRequest(db, { ideaId: team.ideaId, roleSlotId: backend, userId: other.id });
  await seedNotification(db, { userId: owner.id, type: "JOIN_REQUEST_RECEIVED", actorId: other.id, ideaId: team.ideaId });

  const contexts: BrowserContext[] = [];
  try {
    const o = await signedInContext(browser, owner.username, "PASSED", "/");
    contexts.push(o.context);
    await expect(bell(o.page)).toHaveAccessibleName("Notifications, 1 unread");

    // The requester asks to join through the real form.
    const r = await signedInContext(browser, requester.username, "PASSED", `/ideas/${team.ideaId}`);
    contexts.push(r.context);
    await expect(r.page.getByRole("heading", { level: 1, name: team.title })).toBeVisible(SLOW);
    await expect(bell(r.page)).toHaveAccessibleName("Notifications, no unread");
    await requestRole(r.page, "Frontend");

    // The owner's bell shows the new count on the next page load (no polling).
    await o.page.reload();
    await expect(bell(o.page)).toHaveAccessibleName("Notifications, 2 unread", SLOW);
    await expect(bell(o.page).getByTestId("notification-badge")).toHaveText("2");
    await bell(o.page).click();
    await expect(o.page).toHaveURL(/\/notifications$/, SLOW);
    await expect(o.page.getByRole("heading", { level: 1, name: "Notifications" })).toBeVisible(SLOW);

    const fromRequester = item(o.page, `${requester.username} asked to join “${team.title}”.`);
    await expect(fromRequester).toContainText("Unread");
    await expect(item(o.page, other.username)).toContainText("Unread");
    // Opening the page marks nothing.
    await expect(bell(o.page)).toHaveAccessibleName("Notifications, 2 unread");

    // The link goes to the idea page.
    await fromRequester.getByRole("link", { name: /asked to join/ }).click();
    await expect(o.page).toHaveURL(new RegExp(`/ideas/${team.ideaId}$`), SLOW);
    await expect(o.page.getByRole("heading", { level: 1, name: team.title })).toBeVisible(SLOW);

    // Mark one as read: the row loses "Unread", focus moves to its link, the count drops.
    await openNotifications(o.page);
    await fromRequester.getByRole("button", { name: "Mark as read" }).click();
    await expect(fromRequester).not.toContainText("Unread", SLOW);
    await expect(fromRequester.getByRole("button", { name: "Mark as read" })).toHaveCount(0);
    await expect(fromRequester.getByRole("link")).toBeFocused();
    await expect(bell(o.page)).toHaveAccessibleName("Notifications, 1 unread", SLOW);

    // Mark all as read: nothing unread, the result is announced, focus goes to the heading.
    await o.page.getByRole("button", { name: "Mark all as read" }).click();
    await expect(o.page.getByRole("status").filter({ hasText: "Marked 1 notification as read." })).toBeVisible(SLOW);
    await expect(bell(o.page)).toHaveAccessibleName("Notifications, no unread", SLOW);
    await expect(notificationList(o.page).getByText("Unread", { exact: true })).toHaveCount(0);
    await expect(o.page.getByRole("heading", { level: 1, name: "Notifications" })).toBeFocused();
    await expect(o.page.getByRole("button", { name: "Mark all as read" })).toHaveCount(0);
    await audit(o.page);

    // The owner accepts; the requester is told.
    await o.page.goto(`/ideas/${team.ideaId}`);
    const row = pendingRequest(o.page, requester.username);
    await row.getByRole("button", { name: `Accept ${requester.username} as Frontend` }).click();
    await expect(row).toHaveCount(0, SLOW);

    await r.page.reload();
    await expect(bell(r.page)).toHaveAccessibleName("Notifications, 1 unread", SLOW);
    await openNotifications(r.page);
    const accepted = item(r.page, `${owner.username} accepted your request to join “${team.title}”.`);
    await expect(accepted).toContainText("Unread");
    await expect(accepted.getByRole("link")).toHaveAttribute("href", `/teams/${team.teamId}`);
    await audit(r.page);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});

test("a fresh user sees the empty state and a bell with no unread", async ({ page }) => {
  await signInAs(page, uniqueUsername("nfresh"), "PASSED", { callbackUrl: "/notifications", timeout: SLOW.timeout });
  await expect(page.getByRole("heading", { level: 1, name: "Notifications" })).toBeVisible(SLOW);
  await expect(page.getByRole("heading", { name: "No notifications yet" })).toBeVisible();
  await expect(page.getByText(/asks to join your idea/)).toBeVisible();
  await expect(page.getByRole("list", { name: "Notifications" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Mark all as read" })).toHaveCount(0);
  await expect(bell(page)).toHaveAccessibleName("Notifications, no unread");
  await expect(bell(page).getByTestId("notification-badge")).toHaveCount(0);
  await audit(page);
});

test("the badge caps at 9+ while the accessible name keeps the exact count", async ({ browser, db }) => {
  const user = await seedUser(db, { prefix: "nmany", gate: PASSING });
  for (let i = 0; i < 12; i++) await seedNotification(db, { userId: user.id, type: "JOIN_REQUEST_DECLINED" });
  const { context, page } = await signedInContext(browser, user.username, "PASSED", "/notifications");
  try {
    await expect(page.getByRole("heading", { level: 1, name: "Notifications" })).toBeVisible(SLOW);
    await expect(bell(page)).toHaveAccessibleName("Notifications, 12 unread");
    await expect(bell(page).getByTestId("notification-badge")).toHaveText("9+");
    const box = await bell(page).boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    await expect(item(page, "Your request to join an idea was declined.")).toHaveCount(12);
  } finally {
    await context.close();
  }
});

test("signed out: /notifications redirects to sign-in and there is no bell", async ({ page }) => {
  await page.goto("/notifications");
  await expect(page).toHaveURL(/\/signin\?callbackUrl=%2Fnotifications$/, SLOW);
  await expect(page.getByRole("link", { name: /^Notifications, / })).toHaveCount(0);
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible(SLOW);
  await expect(page.getByTestId("notification-bell")).toHaveCount(0);
});
