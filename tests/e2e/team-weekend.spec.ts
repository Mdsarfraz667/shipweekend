import "dotenv/config";
import type { Page } from "@playwright/test";
import { expect, test } from "./db";
import { SLOW, signInAs } from "./helpers";
import { PAST_SATURDAY, seedTask, seedTeam, seedUser, upcomingSaturday } from "./seed";

// Team page after the weekend, the goal lock, the "Who took part?" wording and the private chat link.

test.beforeAll(async ({ request }) => {
  test.setTimeout(240_000);
  await request.get("/teams/warmup-unknown-id", { timeout: 120_000 });
});

async function openTeam(page: Page, teamId: string) {
  await page.goto(`/teams/${teamId}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible(SLOW);
}

test("a started team whose weekend closed reads 'Weekend over' and offers no task, update or goal forms", async ({ page, db }) => {
  test.slow();
  const [owner, mate] = [await seedUser(db, { prefix: "wo" }), await seedUser(db, { prefix: "wm" })];
  const team = await seedTeam(db, { members: [owner, mate], status: "STARTED", weekendDate: PAST_SATURDAY });
  await seedTask(db, { teamId: team.teamId, title: "Left unfinished", createdById: owner.id });

  await signInAs(page, owner.username, "PASSED", { callbackUrl: `/teams/${team.teamId}`, timeout: SLOW.timeout });
  await openTeam(page, team.teamId);
  await expect(page.getByText("Status: Weekend over", { exact: true })).toBeVisible();
  await expect(page.getByTestId("weekend-over-note")).toContainText("The weekend is over.");
  await expect(page.getByText("Left unfinished")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Left unfinished" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add task" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Post update" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save goal" })).toHaveCount(0);
  await expect(page.getByText("The goal was locked in when the team started.")).toBeVisible();
  // The owner can still fix the links.
  await expect(page.getByRole("region", { name: "Links" }).locator("form")).toHaveCount(1);
});

test("a started team this weekend: the goal is locked, tasks and updates stay open", async ({ page, db }) => {
  test.slow();
  const [owner, mate] = [await seedUser(db, { prefix: "lo" }), await seedUser(db, { prefix: "lm" })];
  const team = await seedTeam(db, { members: [owner, mate], status: "STARTED", weekendDate: upcomingSaturday() });

  await signInAs(page, owner.username, "PASSED", { callbackUrl: `/teams/${team.teamId}`, timeout: SLOW.timeout });
  await openTeam(page, team.teamId);
  await expect(page.getByText("Status: Building", { exact: true })).toBeVisible();
  await expect(page.getByTestId("weekend-over-note")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save goal" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add task" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Post update" })).toBeVisible();
});

test("a forming team before the weekend: 'Who took part?' says confirming opens once the team has started", async ({ page, db }) => {
  test.slow();
  const [owner, mate] = [await seedUser(db, { prefix: "fo" }), await seedUser(db, { prefix: "fm" })];
  const team = await seedTeam(db, { members: [owner, mate], status: "FORMING", weekendDate: upcomingSaturday() });

  await signInAs(page, mate.username, "PASSED", { callbackUrl: `/teams/${team.teamId}`, timeout: SLOW.timeout });
  await openTeam(page, team.teamId);
  const section = page.getByRole("region", { name: "Who took part?" });
  await expect(section).toContainText("Confirming opens after the weekend, once the team has started.");
  await expect(section).not.toContainText("never started");
});

test("the chat link is shown to members only; the repository link is public", async ({ page, browser, db }) => {
  test.slow();
  const [owner, mate] = [await seedUser(db, { prefix: "co" }), await seedUser(db, { prefix: "cm" })];
  const team = await seedTeam(db, { members: [owner, mate], status: "STARTED", weekendDate: upcomingSaturday() });
  const chat = `https://discord.gg/room-${team.teamId.slice(0, 8)}`;
  await db.query(`UPDATE "Team" SET "chatUrl" = $1, "repoUrl" = 'https://github.com/acme/app' WHERE id = $2`, [chat, team.teamId]);

  // Signed out: the chat URL is not in the HTML at all.
  await openTeam(page, team.teamId);
  const links = page.getByRole("region", { name: "Links" });
  await expect(links.getByRole("link", { name: /github\.com\/acme\/app/ })).toBeVisible();
  await expect(links).toContainText("Visible to team members");
  expect(await page.content()).not.toContain(chat);

  const member = await browser.newContext();
  try {
    const memberPage = await member.newPage();
    await signInAs(memberPage, mate.username, "PASSED", { callbackUrl: `/teams/${team.teamId}`, timeout: SLOW.timeout });
    await openTeam(memberPage, team.teamId);
    await expect(memberPage.getByRole("region", { name: "Links" }).getByRole("link", { name: new RegExp(chat.replace(/[.]/g, "\\.")) })).toBeVisible();
  } finally {
    await member.close();
  }
});
