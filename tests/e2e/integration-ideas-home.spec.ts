import "dotenv/config";
import { expect, test } from "./db";
import { SLOW, expectNoHorizontalScroll, expectNoSeriousAxeViolations, signInAs, uniqueUsername } from "./helpers";
import { seedRoleSlot, seedTeam, seedUser, upcomingSaturday } from "./seed";

// Landing "Open ideas" strip and the header's Ideas / Post an idea links (integration part B).
const PHONE = { width: 375, height: 812 };

test("the landing page shows at most three open ideas linking to their pages, and a link to /ideas", async ({
  page,
  db,
}) => {
  test.slow();
  const owner = await seedUser(db, { prefix: "hidea" });
  const team = await seedTeam(db, { members: [owner], status: "FORMING", weekendDate: upcomingSaturday() });
  await seedRoleSlot(db, team.ideaId, "Frontend", 0);

  await page.goto("/");
  const strip = page.getByRole("region", { name: "Open ideas" });
  await expect(strip.getByRole("heading", { level: 2, name: "Open ideas" })).toBeVisible(SLOW);
  await expect(strip.getByRole("link", { name: "All open ideas" })).toHaveAttribute("href", "/ideas");
  // An open upcoming idea exists now, so the strip is never empty; parallel tests add more.
  const cards = strip.getByTestId("open-idea");
  const count = await cards.count();
  expect(count).toBeGreaterThanOrEqual(1);
  expect(count).toBeLessThanOrEqual(3);
  await expect(strip.getByText("No open ideas right now")).toHaveCount(0);
  const first = cards.first();
  const href = await first.getByRole("heading", { level: 3 }).getByRole("link").getAttribute("href");
  expect(href).toMatch(/^\/ideas\/[^/]+$/);
  await expect(first).toContainText("Open roles:");

  // Each card title is an h3 under the strip's h2 (no flattened or skipped levels).
  await expect(strip.getByRole("heading", { level: 2 })).toHaveCount(1);

  await expectNoSeriousAxeViolations(page);
  await page.setViewportSize(PHONE);
  await expectNoHorizontalScroll(page);

  await first.getByRole("heading", { level: 3 }).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`${href}$`), SLOW);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible(SLOW);
});

test("header: Ideas for everyone, Post an idea when signed in, aria-current, keyboard, fits 375px", async ({
  page,
  isMobile,
}) => {
  test.slow();
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Ideas" })).toHaveAttribute("href", "/ideas");
  await expect(nav.getByRole("link", { name: "Post an idea" })).toHaveCount(0);

  await nav.getByRole("link", { name: "Ideas" }).click();
  await expect(page).toHaveURL(/\/ideas$/, SLOW);
  await expect(nav.getByRole("link", { name: "Ideas" })).toHaveAttribute("aria-current", "page");

  await signInAs(page, uniqueUsername("hnav"), "PASSED", { timeout: SLOW.timeout });
  const post = nav.getByRole("link", { name: "Post an idea" });
  await expect(post).toHaveAttribute("href", "/ideas/new");
  if (isMobile) {
    await post.click();
  } else {
    await post.focus();
    await expect(post).toBeFocused();
    await page.keyboard.press("Enter");
  }
  await expect(page).toHaveURL(/\/ideas\/new$/, SLOW);
  await expect(page.getByRole("heading", { level: 1, name: "Post an idea" })).toBeVisible(SLOW);
  await expect(post).toHaveAttribute("aria-current", "page");
  // /ideas/new has its own link, so "Ideas" is not also marked current.
  await expect(nav.getByRole("link", { name: "Ideas" })).not.toHaveAttribute("aria-current", "page");

  await page.setViewportSize(PHONE);
  await expectNoHorizontalScroll(page);
  for (const name of ["Ideas", "Demos", "Post an idea", "Profile"]) {
    const box = await nav.getByRole("link", { name }).boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(PHONE.width);
  }
  await expectNoSeriousAxeViolations(page);
});
