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

test("another website cannot spend the sign-in budget: browsers leave the Auth.js cookies out", async ({ page, db, baseURL }) => {
  await page.route("https://github.com/**", (route) => route.fulfill({ contentType: "text/html", body: "<h1>GitHub</h1>" }));
  await page.goto("/signin");
  await page.request.get("/api/auth/csrf");
  await page.getByRole("button", { name: "Continue with GitHub" }).click();
  await expect(page).toHaveURL(/^https:\/\/github\.com\//, SLOW);
  const cookies = await page.context().cookies(baseURL);
  for (const name of ["authjs.pkce.code_verifier", "authjs.csrf-token"]) {
    expect(cookies.find((cookie) => cookie.name === name)?.sameSite).toBe("Lax");
  }

  // A page on another site: an image for the callback, then a form for the sign-in start.
  const other = "http://other-site.test/";
  await page.route(`${other}**`, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<img alt="" src="${baseURL}/api/auth/callback/github?code=x">
        <form method="post" action="${baseURL}/api/auth/signin/github"><button>Go</button></form>`,
    }),
  );
  const image = page.waitForRequest(/\/api\/auth\/callback\/github/);
  await page.goto(other);
  expect((await (await image).allHeaders()).cookie ?? "").not.toContain("authjs.");
  const post = page.waitForRequest((request) => request.method() === "POST" && request.url().includes("/api/auth/signin/github"));
  await page.getByRole("button", { name: "Go" }).click();
  expect((await (await post).allHeaders()).cookie ?? "").not.toContain("authjs.");

  // The real Auth.js refuses such a callback, and nothing was counted.
  const callback = await page.request.fetch("/api/auth/callback/github?code=x", { maxRedirects: 0, headers: { cookie: "none=1" } });
  expect(callback.status()).toBe(302);
  expect(callback.headers().location).toContain("error=");
  const { rows } = await db.query<{ n: string }>(`SELECT count(*) AS n FROM "RateLimit" WHERE "key" LIKE 'sign-in-callback:%'`);
  expect(Number(rows[0].n)).toBe(0);
});
