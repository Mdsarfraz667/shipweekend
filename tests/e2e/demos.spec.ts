import "dotenv/config";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test, type Pool } from "./db";
import { uniqueUsername } from "./helpers";

/** `next dev` compiles a route on its first request; under load that can take most of a test's budget. */
const COMPILE_TIMEOUT = 120_000;
const NAVIGATION_TIMEOUT = 30_000;
/** Per-attempt budget while a lazy screenshot may be swapped for its placeholder under our feet. */
const SWAP_RETRY_TIMEOUT = 5_000;

test.beforeAll(async ({ request }) => {
  test.setTimeout(COMPILE_TIMEOUT * 2);
  // Warm both routes (the shared warmup project does not know about them).
  await request.get("/demos", { timeout: COMPILE_TIMEOUT });
  await request.get("/demos/warmup-unknown-id", { timeout: COMPILE_TIMEOUT });
});

type SeededDemo = { demoId: string; teamId: string; title: string; owner: string; member: string };

const SATURDAY = "2026-01-10";

/** Owner + "Frontend" member, team SHIPPED with a demo. Unique names so parallel tests never collide. */
async function seedShippedDemo(
  pool: Pool,
  options: { screenshotUrl?: string | null; description?: string } = {},
): Promise<SeededDemo> {
  const id = () => `e2e_${randomUUID()}`;
  const owner = uniqueUsername("own");
  const member = uniqueUsername("mem");
  const title = `Demo ${uniqueUsername("t")}`;
  const [ownerId, memberId, ideaId, slotId, teamId, demoId] = [id(), id(), id(), id(), id(), id()];
  const description =
    options.description ?? "We built a tiny tool that tells your team who is blocked, every hour, all weekend long.";

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO "User" (id, username, name, "updatedAt") VALUES ($1, $2, $2, now()), ($3, $4, $4, now())`,
      [ownerId, owner, memberId, member],
    );
    await client.query(
      `INSERT INTO "Idea" (id, "ownerId", title, problem, stack, "weekendDate", "updatedAt")
       VALUES ($1, $2, $3, 'Seeded by the demos e2e spec.', ARRAY['typescript','postgres'], $4, now())`,
      [ideaId, ownerId, title, SATURDAY],
    );
    await client.query(`INSERT INTO "RoleSlot" (id, "ideaId", name, position) VALUES ($1, $2, 'Frontend', 0)`, [slotId, ideaId]);
    await client.query(
      `INSERT INTO "Team" (id, "ideaId", goal, status, "memberCount", "startedAt", "shippedAt", "updatedAt")
       VALUES ($1, $2, 'Ship it', 'SHIPPED', 2, $3, now(), now())`,
      [teamId, ideaId, SATURDAY],
    );
    await client.query(
      `INSERT INTO "TeamMember" (id, "teamId", "userId", "roleSlotId", "isOwner")
       VALUES ($1, $2, $3, NULL, true), ($4, $2, $5, $6, false)`,
      [id(), teamId, ownerId, id(), memberId, slotId],
    );
    await client.query(
      `INSERT INTO "Demo" (id, "teamId", "liveUrl", "repoUrl", description, "screenshotUrl", "submittedById", "updatedAt")
       VALUES ($1, $2, 'https://live.example.com', 'https://github.com/example/weekend', $3, $4, $5, now())`,
      [demoId, teamId, description, options.screenshotUrl ?? null, ownerId],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  return { demoId, teamId, title, owner, member };
}

async function expectNoSeriousAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  const blocking = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(blocking.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

test("the gallery lists a shipped demo and opens its detail page", async ({ page, db }) => {
  const seeded = await seedShippedDemo(db);
  await page.goto("/demos");
  await expect(page).toHaveTitle("Shipped demos · ShipWeekend");
  await expect(page.getByRole("heading", { level: 1, name: "Shipped demos" })).toBeVisible();

  const card = page.getByTestId("demo-card").filter({ hasText: seeded.title });
  await expect(card).toBeVisible();
  await expect(card.getByRole("link", { name: seeded.owner })).toHaveAttribute("href", `/u/${seeded.owner}`);
  const live = card.getByRole("link", { name: /Live demo/ });
  await expect(live).toHaveAttribute("href", "https://live.example.com");
  await expect(live).toHaveAttribute("rel", "noopener noreferrer");

  await card.getByRole("link", { name: seeded.title, exact: true }).click();
  await expect(page).toHaveURL(`/demos/${seeded.demoId}`, { timeout: NAVIGATION_TIMEOUT });
  await expect(page.getByRole("heading", { level: 1, name: seeded.title })).toBeVisible();
  await expect(page).toHaveTitle(`${seeded.title} · ShipWeekend`);
});

test("the detail page shows roles and links each member to their profile", async ({ page, db }) => {
  const seeded = await seedShippedDemo(db);
  await page.goto(`/demos/${seeded.demoId}`);

  const team = page.getByRole("complementary");
  await expect(team.getByRole("listitem").filter({ hasText: seeded.owner })).toContainText("Owner");
  await expect(team.getByRole("listitem").filter({ hasText: seeded.member })).toContainText("Frontend");
  await expect(team.getByRole("link", { name: "Team page" })).toHaveAttribute("href", `/teams/${seeded.teamId}`);
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", seeded.title);

  const memberLink = team.getByRole("link", { name: seeded.member });
  await expect(memberLink).toHaveAttribute("href", `/u/${seeded.member}`);
  // /u/[username] is built in another branch; only the navigation target is asserted here.
  await memberLink.click();
  // Generous timeout: `next dev` compiles the target route on first visit.
  await expect(page).toHaveURL(`/u/${seeded.member}`, { timeout: NAVIGATION_TIMEOUT });
});

test("a broken screenshot URL shows the placeholder", async ({ page, db }) => {
  const seeded = await seedShippedDemo(db, { screenshotUrl: "https://screenshot.invalid/broken.png" });
  await page.goto(`/demos/${seeded.demoId}`);
  const placeholder = page.getByTestId("screenshot-placeholder");
  // The <img> is lazy: it only fails (and is swapped for the placeholder) once it nears the
  // viewport, so scrolling it in is what triggers the swap. The element being scrolled can
  // therefore be detached mid-scroll; retry the scroll until the placeholder is showing.
  const screenshotOrPlaceholder = placeholder.or(page.getByRole("img", { name: `Screenshot of ${seeded.title}` })).first();
  await expect(async () => {
    await screenshotOrPlaceholder.scrollIntoViewIfNeeded({ timeout: SWAP_RETRY_TIMEOUT });
    await expect(placeholder).toBeVisible({ timeout: SWAP_RETRY_TIMEOUT });
  }).toPass({ timeout: NAVIGATION_TIMEOUT });
  await expect(page.getByRole("img", { name: `Screenshot of ${seeded.title} (no screenshot available)` })).toBeVisible();
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute("content", "https://screenshot.invalid/broken.png");
});

test("a page beyond the end shows the empty state; a bad page value falls back to page 1", async ({ page }) => {
  await page.goto("/demos?page=9999");
  await expect(page.getByRole("heading", { level: 2, name: /No demos (on this page|yet)/ })).toBeVisible();
  await expect(page.getByTestId("demo-card")).toHaveCount(0);

  await page.goto("/demos?page=not-a-number");
  await expect(page.getByRole("heading", { level: 1, name: "Shipped demos" })).toBeVisible();
});

test("an unknown demo id shows not found", async ({ page }) => {
  // The HTTP status is 200 because /demos/loading.tsx starts streaming before notFound()
  // runs; Next marks the page noindex instead.
  await page.goto("/demos/does-not-exist");
  await expect(page.getByRole("heading", { name: "We could not find that demo" })).toBeVisible();
  await expect(page.locator('meta[name="robots"][content*="noindex"]').first()).toBeAttached();
});

test("/demos and /demos/[id] have no serious or critical axe violations", async ({ page, db }) => {
  const seeded = await seedShippedDemo(db, { screenshotUrl: "https://screenshot.invalid/a11y.png" });
  await page.goto("/demos");
  await expect(page.getByTestId("demo-card").first()).toBeVisible();
  await expectNoSeriousAxeViolations(page);

  await page.goto(`/demos/${seeded.demoId}`);
  await expect(page.getByRole("heading", { level: 1, name: seeded.title })).toBeVisible();
  await expectNoSeriousAxeViolations(page);
});

test("no horizontal scroll at phone width", async ({ page, db }) => {
  const longWord = "Supercalifragilisticexpialidocious".repeat(4);
  const seeded = await seedShippedDemo(db, { description: `A long word does not break the layout: ${longWord}.` });
  await page.setViewportSize({ width: 375, height: 812 });

  await page.goto("/demos");
  await expect(page.getByTestId("demo-card").first()).toBeVisible();
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

  await page.goto(`/demos/${seeded.demoId}`);
  await expect(page.getByRole("heading", { level: 1, name: seeded.title })).toBeVisible();
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
});
