import { expect, test } from "./db";
import { SLOW, expectNoAxeViolations, expectNoHorizontalScroll, signInAs } from "./helpers";
import { seedTeam, seedUser, upcomingSaturday } from "./seed";

// Rate limits as a person sees them (docs/DECISIONS.md D-030). Counting itself is tested
// on real PostgreSQL in tests/integration/rate-limit*.test.ts.
test.describe.configure({ timeout: 180_000 });

test("posting too many ideas: the form says when to try again and keeps what was typed", async ({ page, db }) => {
  const user = await seedUser(db, { prefix: "limit", gate: { status: "PASSED", mergedPrs: 42, contributions: 900 } });
  await signInAs(page, user.username, "PASSED", { callbackUrl: "/ideas/new", timeout: SLOW.timeout });
  await expect(page.getByRole("button", { name: "Add a role" })).toBeVisible(SLOW);
  // A full window that ends in half an hour, instead of posting ten ideas by hand.
  await db.query(
    `INSERT INTO "RateLimit" ("key", "count", "expiresAt") VALUES ($1, 10, (now() AT TIME ZONE 'UTC') + interval '29 minutes 30 seconds')`,
    [`post-idea:${user.id}`],
  );

  const title = page.getByRole("textbox", { name: "Title", exact: true });
  await title.fill("One idea too many");
  await page
    .getByRole("textbox", { name: "Problem", exact: true })
    .fill("Small teams lose track of who is building what over a weekend, so nothing ships.");
  await page.getByRole("textbox", { name: "Stack", exact: true }).fill("typescript");
  await page.getByRole("combobox", { name: "Weekend", exact: true }).selectOption({ index: 1 });
  await page.getByRole("textbox", { name: "Role 1", exact: true }).fill("Backend");
  await page.getByRole("button", { name: "Post idea" }).click();

  const alert = page.getByRole("alert").filter({ hasText: "You have posted a lot of ideas" });
  await expect(alert).toHaveText(/^You have posted a lot of ideas in a short time\. Please try again in (28|29|30) minutes\.$/, SLOW);
  await expect(page).toHaveURL(/\/ideas\/new$/);
  await expect(title).toHaveValue("One idea too many");
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolations(page);
  const { rows } = await db.query<{ n: string }>(`SELECT count(*) AS n FROM "Idea" WHERE "ownerId" = $1`, [user.id]);
  expect(Number(rows[0].n)).toBe(0);
});

test("posting too many team updates: the form says when to try again and keeps the text", async ({ page, db }) => {
  const user = await seedUser(db, { prefix: "limit", gate: { status: "PASSED", mergedPrs: 42, contributions: 900 } });
  const { teamId } = await seedTeam(db, { members: [user], status: "STARTED", weekendDate: upcomingSaturday() });
  await db.query(
    `INSERT INTO "RateLimit" ("key", "count", "expiresAt") VALUES ($1, 30, (now() AT TIME ZONE 'UTC') + interval '29 minutes 30 seconds')`,
    [`post-update:${user.id}`],
  );
  await signInAs(page, user.username, "PASSED", { callbackUrl: `/teams/${teamId}`, timeout: SLOW.timeout });

  const body = page.getByLabel("Post an update");
  await body.fill("One update too many");
  await page.getByRole("button", { name: "Post update" }).click();

  const alert = page.getByRole("alert").filter({ hasText: "You have posted a lot of updates" });
  await expect(alert).toHaveText(/Please try again in (28|29|30) minutes\.$/, SLOW);
  await expect(body).toHaveValue("One update too many");
  await expectNoAxeViolations(page);
});

test("Continue with GitHub still goes to GitHub", async ({ page }) => {
  await page.route("https://github.com/**", (route) => route.fulfill({ contentType: "text/html", body: "<h1>GitHub</h1>" }));
  await page.goto("/signin");

  await page.getByRole("button", { name: "Continue with GitHub" }).click();

  await expect(page).toHaveURL(/^https:\/\/github\.com\/login\/oauth\/authorize\?/, SLOW);
});
