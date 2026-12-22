import "dotenv/config";
import { expect, test } from "./db";
import { SLOW, expectNoHorizontalScroll, expectNoSeriousAxeViolations, signInAs, uniqueUsername } from "./helpers";
import { PAST_SATURDAY, seedDemo, seedTeam, seedUser } from "./seed";

// Landing page "Latest demos" strip (item 6) and header navigation (item 5).
const PHONE = { width: 375, height: 812 };

test("the landing page shows the newest shipped demos (at most three) linking to their pages", async ({ page, db }) => {
  test.slow();
  const seeded: { title: string; demoId: string }[] = [];
  for (let i = 0; i < 4; i++) {
    const owner = await seedUser(db, { prefix: "home" });
    const team = await seedTeam(db, { members: [owner], status: "SHIPPED", weekendDate: PAST_SATURDAY });
    seeded.push({ title: team.title, demoId: await seedDemo(db, team.teamId, owner.id) });
  }

  await page.goto("/");
  const strip = page.getByRole("region", { name: "Latest demos" });
  await expect(strip.getByRole("heading", { level: 2, name: "Latest demos" })).toBeVisible(SLOW);
  const cards = strip.getByTestId("latest-demo");
  await expect(cards).toHaveCount(3);
  // Other workers may ship demos at the same time, so only assert our newest one when it is still on top.
  const newest = seeded[seeded.length - 1];
  const newestCard = cards.filter({ hasText: newest.title });
  if ((await newestCard.count()) > 0) {
    await expect(newestCard.getByRole("link", { name: newest.title })).toHaveAttribute("href", `/demos/${newest.demoId}`);
  }
  await expect(cards.filter({ hasText: seeded[0].title })).toHaveCount(0);
  await expect(strip.getByRole("link", { name: "All shipped demos" })).toHaveAttribute("href", "/demos");

  await expectNoSeriousAxeViolations(page);
  await page.setViewportSize(PHONE);
  await expectNoHorizontalScroll(page);
});

test("header: Demos for everyone, Profile only when signed in, usable by keyboard", async ({ page, isMobile }) => {
  test.slow();
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Demos" })).toHaveAttribute("href", "/demos");
  await expect(nav.getByRole("link", { name: "Profile" })).toHaveCount(0);

  await signInAs(page, uniqueUsername("nav"), "PASSED", { timeout: SLOW.timeout });
  const profile = nav.getByRole("link", { name: "Profile" });
  await expect(profile).toHaveAttribute("href", "/settings/profile");

  if (isMobile) {
    await profile.click();
  } else {
    await profile.focus();
    await expect(profile).toBeFocused();
    await page.keyboard.press("Enter");
  }
  await expect(page).toHaveURL(/\/settings\/profile$/, SLOW);
  await expect(page.getByRole("heading", { level: 1, name: "Profile settings" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Profile" })).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("link", { name: "Demos" })).not.toHaveAttribute("aria-current", "page");

  await page.setViewportSize(PHONE);
  await expectNoHorizontalScroll(page);
  for (const name of ["Demos", "Profile"]) {
    const box = await nav.getByRole("link", { name }).boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
});
