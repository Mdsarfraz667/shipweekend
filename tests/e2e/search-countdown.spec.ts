import "dotenv/config";
import type { Page } from "@playwright/test";
import { IDEA_LIMITS, SEARCH_MAX_LENGTH } from "../../src/config/ideas";
import { expect as baseExpect, test, type Pool } from "./db";
import { expectNoAxeViolations, expectNoHorizontalScroll, SLOW, uniqueUsername } from "./helpers";
import { PAST_SATURDAY, seedRoleSlot, seedTeam, seedUser, upcomingSaturday, type TeamStatus } from "./seed";

// F-15: search on /ideas (`q`) and the weekend countdown on cards, the idea page and the team page.
// Playwright runs against the real clock, so countdown sentences are matched with tolerant patterns.

const expect = baseExpect.configure({ timeout: 30_000 });

/** Every sentence the countdown can say before or during a weekend that has not closed. */
const UPCOMING_OR_RUNNING =
  /^(Starts in \d+ days|Starts tomorrow|Starts in less than an hour|Weekend in progress: (\d+ days?( \d+ hours?)?|\d+ hours?|less than an hour) left)$/;
const ENDED = /^Ended (today|yesterday|\d+ days ago)$/;
const DEMO_DUE = /^Demo due in (\d+ days?( \d+ hours?)?|\d+ hours?|less than an hour) \(Monday 00:00 UTC\)$/;

/** Letters and digits only: safe in a title, a URL and a regular expression. */
function uniqueToken(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/** An idea that browse lists: OPEN, team FORMING, one open role. Stack is typescript + postgres. */
async function seedListedIdea(db: Pool, title: string, weekendDate = upcomingSaturday()) {
  const owner = await seedUser(db, { prefix: "so" });
  const team = await seedTeam(db, { members: [owner], status: "FORMING", weekendDate, title });
  await seedRoleSlot(db, team.ideaId, "Backend", 0);
  return team;
}

async function seedTeamOn(db: Pool, status: TeamStatus, weekendDate: string, title: string) {
  const owner = await seedUser(db, { prefix: "st" });
  return seedTeam(db, { members: [owner], status, weekendDate, title });
}

function searchBox(page: Page) {
  return page.getByRole("searchbox", { name: "Search" });
}

function card(page: Page, title: string) {
  return page.getByRole("article", { name: title });
}

test("typing a search and submitting finds the idea, puts q in the URL and survives a filter change", async ({ page, db }) => {
  test.slow();
  const token = uniqueToken("srch");
  const title = `Invoice helper ${token}`;
  await seedListedIdea(db, title);

  await page.goto("/ideas");
  await searchBox(page).fill(token.toUpperCase());
  await searchBox(page).press("Enter"); // keyboard submit; the GET form works without a click
  await expect(page).toHaveURL(new RegExp(`[?&]q=${token.toUpperCase()}(&|$)`));
  await expect(page.getByTestId("ideas-count")).toHaveText(`1 open idea matching “${token.toUpperCase()}”`);
  await expect(searchBox(page)).toHaveValue(token.toUpperCase());
  await expect(card(page, title)).toBeVisible();
  await expect(card(page, title).getByTestId("idea-countdown")).toHaveText(UPCOMING_OR_RUNNING);

  // A filter change keeps the search.
  await page.getByRole("textbox", { name: "Skill", exact: true }).fill("typescript");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page).toHaveURL(/skill=typescript/);
  await expect(page).toHaveURL(new RegExp(`[?&]q=${token.toUpperCase()}(&|$)`));
  await expect(page.getByTestId("ideas-count")).toHaveText(`1 open idea matching “${token.toUpperCase()}” and your filters`);
  await expect(card(page, title)).toBeVisible();

  // A filter that excludes it: the search is still applied and nothing matches.
  await page.getByRole("textbox", { name: "Skill", exact: true }).fill("cobol");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByRole("heading", { name: `Nothing matched “${token.toUpperCase()}”` })).toBeVisible();
});

test("q survives pagination", async ({ page, db }) => {
  test.slow();
  const token = uniqueToken("pg");
  for (let i = 0; i < 13; i++) {
    await seedListedIdea(db, `Paged ${token} ${String(i).padStart(2, "0")}`);
  }

  await page.goto(`/ideas?q=${token}`);
  await expect(page.getByTestId("ideas-count")).toHaveText(`13 open ideas matching “${token}” · page 1 of 2`, SLOW);
  await page.getByRole("navigation", { name: "Idea pages" }).getByRole("link", { name: "Next" }).click();
  await expect(page).toHaveURL(new RegExp(`[?&]q=${token}&page=2$`));
  await expect(page.getByTestId("ideas-count")).toHaveText(`13 open ideas matching “${token}” · page 2 of 2`);
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(searchBox(page)).toHaveValue(token);
});

test("no results: says nothing matched, and Clear search removes only q", async ({ page }) => {
  const token = uniqueToken("none");
  await page.goto(`/ideas?q=${token}&skill=typescript`);
  await expect(page.getByRole("heading", { name: `Nothing matched “${token}”` })).toBeVisible(SLOW);
  await expect(page.getByTestId("ideas-count")).toHaveText(`0 open ideas matching “${token}” and your filters`);

  await page.getByRole("link", { name: "Clear search" }).click();
  await expect(page).toHaveURL(/\/ideas\?skill=typescript$/);
  await expect(searchBox(page)).toHaveValue("");
  await expect(page.getByRole("textbox", { name: "Skill", exact: true })).toHaveValue("typescript");
  await expect(page.getByRole("heading", { name: /Nothing matched/ })).toHaveCount(0);
});

test("search text is shown as text, never as HTML", async ({ page }) => {
  const token = uniqueToken("x");
  const q = `<b>${token}</b>`;
  await page.goto(`/ideas?q=${encodeURIComponent(q)}`);
  await expect(page.getByTestId("ideas-count")).toHaveText(`0 open ideas matching “${q}”`, SLOW);
  await expect(page.locator("main b")).toHaveCount(0);
});

test("the idea page and the team page show the countdown; a started team sees when the demo is due", async ({ page, db }) => {
  test.slow();
  const title = `Countdown ${uniqueToken("cd")}`;
  const team = await seedTeamOn(db, "STARTED", upcomingSaturday(), title);

  await page.goto(`/ideas/${team.ideaId}`);
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible(SLOW);
  await expect(page.getByTestId("idea-countdown")).toHaveText(UPCOMING_OR_RUNNING);

  await page.goto(`/teams/${team.teamId}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(title, SLOW);
  await expect(page.getByTestId("team-countdown")).toHaveText(UPCOMING_OR_RUNNING);
  await expect(page.getByTestId("demo-due")).toHaveText(DEMO_DUE);
});

test("after the weekend the countdown says it ended and agrees with the 'Weekend over' badge", async ({ page, db }) => {
  test.slow();
  const title = `Ended ${uniqueToken("en")}`;
  const team = await seedTeamOn(db, "STARTED", PAST_SATURDAY, title);

  await page.goto(`/ideas/${team.ideaId}`);
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible(SLOW);
  await expect(page.getByTestId("idea-status")).toContainText("Weekend over");
  await expect(page.getByTestId("idea-countdown")).toHaveText(ENDED);

  await page.goto(`/teams/${team.teamId}`);
  await expect(page.getByText("Status: Weekend over", { exact: true })).toBeVisible(SLOW);
  await expect(page.getByTestId("team-countdown")).toHaveText(ENDED);
  await expect(page.getByTestId("demo-due")).toHaveCount(0);
});

test("search and countdown pages have no axe violations and no horizontal scroll at 320px", async ({ page, db }) => {
  test.slow();
  await page.setViewportSize({ width: 320, height: 720 });
  const token = uniqueToken("ax");
  const listed = await seedListedIdea(db, `Narrow screen ${token}`);
  const started = await seedTeamOn(db, "STARTED", upcomingSaturday(), `Narrow team ${uniqueUsername("nt")}`);

  const paths = [
    `/ideas?q=${token}`,
    `/ideas?q=${uniqueToken("nomatch")}&skill=typescript`,
    `/ideas/${listed.ideaId}`,
    `/teams/${started.teamId}`,
  ];
  for (const path of paths) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible(SLOW);
    await expectNoAxeViolations(page, path);
    await expectNoHorizontalScroll(page);
  }
});

test("words longer than the screen wrap instead of scrolling the page sideways at 320px", async ({ page, db }) => {
  test.slow();
  await page.setViewportSize({ width: 320, height: 720 });
  const token = uniqueToken("long");
  const longTitle = token.padEnd(IDEA_LIMITS.titleMax, "W");
  const idea = await seedListedIdea(db, longTitle);
  await seedRoleSlot(db, idea.ideaId, "W".repeat(IDEA_LIMITS.roleNameMax), 1);
  await db.query(`UPDATE "Idea" SET problem = $2, stack = $3 WHERE id = $1`, [
    idea.ideaId,
    "W".repeat(IDEA_LIMITS.problemMax),
    ["w".repeat(IDEA_LIMITS.stackTagMax)],
  ]);

  const paths = [
    `/ideas?q=${longTitle}`,
    `/ideas?q=${uniqueToken("nomatch").padEnd(SEARCH_MAX_LENGTH, "W")}`,
    `/ideas/${idea.ideaId}`,
    `/teams/${idea.teamId}`,
  ];
  for (const path of paths) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible(SLOW);
    // Soft: one run names every page that overflows.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect.soft(overflow, `horizontal overflow of ${path}`).toBeLessThanOrEqual(0);
  }
});
