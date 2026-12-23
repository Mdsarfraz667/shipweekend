import "dotenv/config";
import type { BrowserContext, Page } from "@playwright/test";
import { nextSaturday, toIsoDate } from "../../src/lib/dates";
import { formatWeekendDate } from "../../src/lib/format-date";
import { expect as baseExpect, test, type Pool } from "./db";
import {
  SLOW,
  expectNoAxeViolations,
  expectNoHorizontalScroll,
  expectVisibleFocus,
  signInAs,
  uniqueUsername,
} from "./helpers";
import { joinForm, signedInContext } from "./join-helpers";
import { PAST_SATURDAY, seedJoinRequest, seedRoleSlot, seedTeam, seedUser } from "./seed";

// F-18 a weekend that has passed. Every test makes its own missed idea, so moving one never
// changes what another test, or the other project on the same database, sees.
const expect = baseExpect.configure({ timeout: SLOW.timeout });
test.describe.configure({ timeout: 180_000 });

const PASSING = { status: "PASSED", mergedPrs: 42, contributions: 900 } as const;
const NARROWEST = { width: 320, height: 800 };
const UPCOMING = /^(Starts in \d+ days|Starts tomorrow|Starts in less than an hour)$/;

/** Owner, one member (Frontend), one open role (Backend) with a pending request; weekend long over. */
async function seedMissedIdea(db: Pool) {
  const owner = await seedUser(db, { prefix: "mo", gate: PASSING });
  const member = await seedUser(db, { prefix: "mm", gate: PASSING });
  const requester = await seedUser(db, { prefix: "mr", gate: PASSING });
  const team = await seedTeam(db, {
    members: [owner, member],
    status: "FORMING",
    weekendDate: PAST_SATURDAY,
    title: `Missed ${uniqueUsername("idea")}`,
  });
  const roleSlotId = await seedRoleSlot(db, team.ideaId, "Backend", 1);
  await seedJoinRequest(db, { ideaId: team.ideaId, roleSlotId, userId: requester.id });
  return { owner, member, requester, ...team };
}

function moveButton(page: Page) {
  return page.getByRole("button", { name: /^Move to the next weekend/ });
}

function movedMessage(page: Page) {
  return page.getByRole("status").filter({ hasText: /^Moved to Sat \d+ \w+ \d{4}\./ });
}

/** Axe and no sideways scroll at the project's width and at 320 px. */
async function audit(page: Page): Promise<void> {
  const original = page.viewportSize();
  for (const size of [original, NARROWEST]) {
    if (size) await page.setViewportSize(size);
    await expectNoHorizontalScroll(page);
    await expectNoAxeViolations(page);
  }
  if (original) await page.setViewportSize(original);
}

async function expectListed(page: Page, title: string, listed: boolean): Promise<void> {
  await page.goto(`/ideas?q=${encodeURIComponent(title)}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("article", { name: title })).toHaveCount(listed ? 1 : 0);
}

test("the owner moves a missed idea from its page; it is listed again and the member is told", async ({ page, browser, db }) => {
  test.slow();
  const idea = await seedMissedIdea(db);
  await expectListed(page, idea.title, false);

  await signInAs(page, idea.owner.username, "PASSED", { callbackUrl: `/ideas/${idea.ideaId}`, timeout: SLOW.timeout });
  await expect(page.getByRole("heading", { level: 1, name: idea.title })).toBeVisible();
  await expect(page.getByTestId("idea-status")).toContainText("Weekend over");
  await expect(page.getByText("This weekend has passed.")).toBeVisible();
  await audit(page);

  await moveButton(page).click();

  await expect(movedMessage(page)).toBeVisible();
  await expect(movedMessage(page)).toBeFocused();
  await expect(moveButton(page)).toHaveCount(0);
  await expect(page.getByTestId("idea-status")).toContainText("Open");
  await expect(page.getByTestId("idea-countdown")).toHaveText(UPCOMING);
  const newDate = await page.locator("header time").first().textContent();
  expect(newDate).toBe(formatWeekendDate(nextSaturday(new Date())));
  await audit(page);
  await expectListed(page, idea.title, true);

  const contexts: BrowserContext[] = [];
  try {
    for (const user of [idea.member, idea.requester]) {
      const other = await signedInContext(browser, user.username, "PASSED", "/notifications");
      contexts.push(other.context);
      const link = other.page.getByRole("link", { name: `${idea.owner.username} moved “${idea.title}” to ${newDate}.` });
      await expect(link).toHaveCount(1);
      await expect(link).toHaveAttribute("href", `/ideas/${idea.ideaId}`);
    }
    await audit(contexts[0]!.pages()[0]!);
  } finally {
    for (const context of contexts) await context.close();
  }
});

test("a visitor and a signed-in developer see the notice and no request form", async ({ page, db }) => {
  const idea = await seedMissedIdea(db);
  const developer = await seedUser(db, { prefix: "md", gate: PASSING });

  await page.goto(`/ideas/${idea.ideaId}`);
  const notice = page.getByRole("region", { name: "Not taking requests" });
  await expect(notice).toContainText("This weekend has passed");
  await expect(page.getByTestId("idea-status")).toContainText("Weekend over");
  await expect(page.getByRole("link", { name: "Sign in to request" })).toHaveCount(0);
  await expect(moveButton(page)).toHaveCount(0);
  await audit(page);

  await signInAs(page, developer.username, "PASSED", { callbackUrl: `/ideas/${idea.ideaId}`, timeout: SLOW.timeout });
  await expect(notice).toContainText("This weekend has passed");
  await expect(joinForm(page)).toHaveCount(0);
  await expect(moveButton(page)).toHaveCount(0);
});

test("keyboard only: the dashboard next step leads to the idea, and the dashboard button moves it", async ({ page, db }) => {
  const idea = await seedMissedIdea(db);
  await signInAs(page, idea.owner.username, "PASSED", { callbackUrl: "/dashboard", timeout: SLOW.timeout });
  const step = page.getByRole("link", { name: /^Move it to the next weekend or close it/ });
  await expect(step).toHaveAttribute("href", `/ideas/${idea.ideaId}#owner-controls-title`);
  await audit(page);

  // Reach the button with Tab from the link just before it in the same card.
  await page.getByRole("link", { name: `Team page for ${idea.title}` }).focus();
  await page.keyboard.press("Tab");
  await expect(moveButton(page)).toBeFocused();
  await expectVisibleFocus(page);
  await page.keyboard.press("Enter");

  await expect(movedMessage(page)).toBeFocused();
  await expect(moveButton(page)).toHaveCount(0);
  await expect(step).toHaveCount(0);
  const { rows } = await db.query<{ day: string }>(`SELECT to_char("weekendDate", 'YYYY-MM-DD') AS day FROM "Idea" WHERE id = $1`, [
    idea.ideaId,
  ]);
  expect(rows[0]?.day).toBe(toIsoDate(nextSaturday(new Date())));
});

test("a stale page: moving an idea that was already moved shows a plain error", async ({ page, db }) => {
  const idea = await seedMissedIdea(db);
  await signInAs(page, idea.owner.username, "PASSED", { callbackUrl: `/ideas/${idea.ideaId}`, timeout: SLOW.timeout });
  await expect(moveButton(page)).toBeVisible();
  // As if another tab had moved it after this page was loaded.
  await db.query(`UPDATE "Idea" SET "weekendDate" = $1 WHERE id = $2`, [toIsoDate(nextSaturday(new Date())), idea.ideaId]);

  await moveButton(page).click();

  await expect(page.getByRole("alert").filter({ hasText: "This weekend is not over, so there is nothing to move." })).toBeVisible();
  await expect(moveButton(page)).toHaveCount(0);
});

test("before the move, the team page offers no start and accepting a request is refused with a plain message", async ({ page, db }) => {
  const idea = await seedMissedIdea(db);
  await signInAs(page, idea.owner.username, "PASSED", { callbackUrl: `/teams/${idea.teamId}`, timeout: SLOW.timeout });
  await expect(page.getByText("This weekend has passed, so the team cannot start.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Start the team" })).toHaveCount(0);

  await page.getByRole("link", { name: "Go to your idea" }).click();
  await page.getByRole("button", { name: `Accept ${idea.requester.username} as Backend` }).click();
  await expect(page.getByText("This weekend has passed, so nobody can join now. Move the idea to the next weekend first.")).toBeVisible();
});

test("a request form opened before the weekend ended is refused and replaced by the notice", async ({ page, db }) => {
  const idea = await seedMissedIdea(db);
  const developer = await seedUser(db, { prefix: "ms", gate: PASSING });
  const setWeekend = (day: string) => db.query(`UPDATE "Idea" SET "weekendDate" = $1 WHERE id = $2`, [day, idea.ideaId]);
  await setWeekend(toIsoDate(nextSaturday(new Date())));
  await signInAs(page, developer.username, "PASSED", { callbackUrl: `/ideas/${idea.ideaId}`, timeout: SLOW.timeout });
  await joinForm(page).getByRole("radio", { name: "Backend" }).check();
  await setWeekend(PAST_SATURDAY);

  await joinForm(page).getByRole("button", { name: "Send request" }).click();

  await expect(page.getByRole("region", { name: "Not taking requests" })).toContainText("This weekend has passed");
  await expect(joinForm(page)).toHaveCount(0);
});
