import "dotenv/config";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { Pool } from "pg";
import { nextSaturday, toIsoDate } from "../../src/lib/dates";
import { e2eDatabaseUrl, requireTestDatabaseUrl } from "../setup/isolation";
import { signInAs, uniqueUsername } from "./helpers";

// Same database as the dev server Playwright starts (playwright.config.ts). Plain `pg`
// because the generated Prisma client is ESM-only and Playwright loads specs as CommonJS.
const pool = new Pool({ connectionString: e2eDatabaseUrl(requireTestDatabaseUrl(), process.cwd()), max: 2 });

test.afterAll(async () => {
  await pool.end();
});

async function upsertUser(username: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO "User" (id, username, name, "updatedAt") VALUES ($1, $2, $2, now())
     ON CONFLICT (username) DO UPDATE SET username = EXCLUDED.username RETURNING id`,
    [randomUUID(), username],
  );
  return rows[0].id;
}

/**
 * Idea + one role slot + FORMING team owned by `ownerUsername` (created if missing),
 * with the owner as member #1 — the same rows the app creates for a new idea.
 */
async function createTeam(ownerUsername: string, options: { goal?: string; withMember?: boolean } = {}) {
  const ownerId = await upsertUser(ownerUsername);
  const idea = { id: randomUUID(), title: `Team test ${ownerUsername}` };
  const slotId = randomUUID();
  const team = { id: randomUUID() };
  await pool.query(
    `INSERT INTO "Idea" (id, "ownerId", title, problem, stack, "weekendDate", "updatedAt")
     VALUES ($1, $2, $3, 'Testing the team page.', ARRAY['typescript'], $4, now())`,
    [idea.id, ownerId, idea.title, toIsoDate(nextSaturday(new Date()))],
  );
  await pool.query(`INSERT INTO "RoleSlot" (id, "ideaId", name, position) VALUES ($1, $2, 'Backend', 0)`, [slotId, idea.id]);
  await pool.query(`INSERT INTO "Team" (id, "ideaId", goal, "updatedAt") VALUES ($1, $2, $3, now())`, [
    team.id,
    idea.id,
    options.goal ?? null,
  ]);
  await pool.query(`INSERT INTO "TeamMember" (id, "teamId", "userId", "isOwner") VALUES ($1, $2, $3, true)`, [
    randomUUID(),
    team.id,
    ownerId,
  ]);
  if (options.withMember) {
    const memberId = await upsertUser(uniqueUsername("mate"));
    await pool.query(`INSERT INTO "TeamMember" (id, "teamId", "userId", "roleSlotId") VALUES ($1, $2, $3, $4)`, [
      randomUUID(),
      team.id,
      memberId,
      slotId,
    ]);
    await pool.query(`UPDATE "Team" SET "memberCount" = 2 WHERE id = $1`, [team.id]);
  }
  return { team, idea };
}

/** Server actions re-render the page; give them time when the machine is busy. */
const ACTION_TIMEOUT = { timeout: 30_000 };

async function expectNoSeriousAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  const blocking = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(blocking.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test("owner sets the goal, starts the team, adds and finishes a task, posts an update", async ({ page }) => {
  test.slow();
  const owner = uniqueUsername("own");
  await signInAs(page, owner);
  const { team } = await createTeam(owner, { withMember: true });
  await page.goto(`/teams/${team.id}`);

  const start = page.getByRole("button", { name: "Start the team" });
  await expect(start).toBeDisabled();
  await expect(page.getByText("Set the goal first")).toBeVisible();
  await expectNoSeriousAxeViolations(page);

  // Invalid goal → error on the field.
  const goalInput = page.getByLabel("By Sunday, a user can …");
  await goalInput.fill("abc");
  await page.getByRole("button", { name: "Save goal" }).click();
  await expect(goalInput).toHaveAttribute("aria-invalid", "true", ACTION_TIMEOUT);

  await goalInput.fill("post an idea and find a team");
  await page.getByRole("button", { name: "Save goal" }).click();
  await expect(page.getByRole("strong").filter({ hasText: "post an idea and find a team" })).toBeVisible(ACTION_TIMEOUT);
  await expect(start).toBeEnabled();

  await start.click();
  await expect(page.getByText("Status: Building", { exact: true })).toBeVisible(ACTION_TIMEOUT);
  await expect(page.getByRole("button", { name: "Start the team" })).toHaveCount(0);

  await page.getByLabel("New task").fill("Wire up the database");
  await page.getByRole("button", { name: "Add task" }).click();
  const taskCheckbox = page.getByRole("checkbox", { name: "Wire up the database" });
  await expect(taskCheckbox).not.toBeChecked(ACTION_TIMEOUT);
  await taskCheckbox.check();
  await expect(page.getByText("1 of 1 done")).toBeVisible(ACTION_TIMEOUT);
  await page.reload();
  await expect(page.getByRole("checkbox", { name: "Wire up the database" })).toBeChecked();

  await page.getByLabel("Post an update").fill("Database is live.");
  await page.getByRole("button", { name: "Post update" }).click();
  const feed = page.getByRole("region", { name: "Progress updates" }).getByRole("listitem");
  await expect(feed.filter({ hasText: "Database is live." })).toBeVisible(ACTION_TIMEOUT);
  await expect(feed.first().locator("time")).toHaveAttribute("datetime", /^\d{4}-\d{2}-\d{2}T/);

  await expectNoSeriousAxeViolations(page);
  await expectNoHorizontalScroll(page);

  const { rows } = await pool.query(`SELECT status, "startedAt" FROM "Team" WHERE id = $1`, [team.id]);
  expect(rows[0].status).toBe("STARTED");
  expect(rows[0].startedAt).not.toBeNull();
});

test("a signed-out visitor sees a read-only page with no forms", async ({ page }) => {
  const { team, idea } = await createTeam(uniqueUsername("own"), { goal: "see the team page", withMember: true });
  await page.goto(`/teams/${team.id}`);

  await expect(page.getByRole("heading", { level: 1, name: idea.title })).toBeVisible();
  await expect(page.getByText("By Sunday, a user can")).toBeVisible();
  await expect(page.getByRole("main").locator("form")).toHaveCount(0);
  await expect(page.getByText("No tasks yet")).toBeVisible();
  await expect(page.getByText("No updates yet")).toBeVisible();
  await expect(page.getByText("2 of 4")).toBeVisible();

  await expectNoSeriousAxeViolations(page);
  await expectNoHorizontalScroll(page);
});

test("a signed-in non-member sees no forms", async ({ page }) => {
  test.slow();
  const { team } = await createTeam(uniqueUsername("own"), { goal: "see the team page" });
  await signInAs(page, uniqueUsername("visitor"));
  await page.goto(`/teams/${team.id}`);

  await expect(page.getByText("You are viewing this team as a visitor")).toBeVisible();
  await expect(page.getByRole("main").locator("form")).toHaveCount(0);
});

test("an unknown team id shows not found", async ({ page }) => {
  await page.goto("/teams/does-not-exist");
  await expect(page.getByRole("heading", { name: "We could not find that team" })).toBeVisible();
  // loading.tsx makes the response stream, so Next keeps status 200 and adds noindex
  // (node_modules/next/dist/docs/app/api-reference/functions/not-found.md).
  await expect(page.locator('meta[name="robots"][content="noindex"]')).not.toHaveCount(0);
});

test("the owner view fits a 375px wide screen", async ({ page }) => {
  test.slow();
  const owner = uniqueUsername("own");
  await signInAs(page, owner);
  const { team } = await createTeam(owner, { goal: "x".repeat(200), withMember: true });
  await pool.query(`UPDATE "Team" SET "repoUrl" = $1 WHERE id = $2`, [
    `https://github.com/example/${"long-repository-name-".repeat(8)}`,
    team.id,
  ]);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/teams/${team.id}`);
  await expect(page.getByRole("button", { name: "Start the team" })).toBeEnabled();
  await expectNoHorizontalScroll(page);
});
