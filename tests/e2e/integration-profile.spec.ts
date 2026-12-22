import "dotenv/config";
import type { Page } from "@playwright/test";
import { expect, test } from "./db";
import { SLOW, expectNoHorizontalScroll, expectNoSeriousAxeViolations } from "./helpers";
import { PAST_SATURDAY, seedConfirmation, seedDemo, seedTeam, seedUser } from "./seed";

// ShippedProjects, ReliabilityCard and VerifiedBadge on /u/[username] (item 3).
const PHONE = { width: 375, height: 812 };

// Sign-in, server actions and first compiles share a busy machine with other test runs.
test.describe.configure({ timeout: 180_000 });

// Distinctive values that must never reach the public page.
const SECRET_MERGED_PRS = 7317;
const SECRET_CONTRIBUTIONS = 98_765;

test.beforeAll(async ({ request }) => {
  test.setTimeout(240_000);
  await request.get("/u/warmup-unknown-user", { timeout: 120_000 });
});

async function openProfile(page: Page, username: string) {
  await page.goto(`/u/${username}`);
  await expect(page.getByRole("heading", { level: 1, name: username })).toBeVisible(SLOW);
}

test("a developer with a shipped project and a reliability score sees both, with the verified badge", async ({
  page,
  db,
  request,
}) => {
  test.slow();
  const ana = await seedUser(db, {
    prefix: "ana",
    email: `ana-${Date.now()}@private.example.com`,
    gate: { status: "PASSED", mergedPrs: SECRET_MERGED_PRS, contributions: SECRET_CONTRIBUTIONS },
  });
  const ben = await seedUser(db, { prefix: "ben" });
  const cara = await seedUser(db, { prefix: "cara" });
  const team = await seedTeam(db, { members: [ana, ben, cara], status: "SHIPPED", weekendDate: PAST_SATURDAY });
  const demoId = await seedDemo(db, team.teamId, ana.id);
  // Two distinct teammates say "took part": (1 + 2) / (2 + 2) = 75 %.
  await seedConfirmation(db, team.teamId, ben.id, ana.id, true);
  await seedConfirmation(db, team.teamId, cara.id, ana.id, true);

  await openProfile(page, ana.username);
  await expect(page.getByTestId("verified-badge")).toHaveText(/Verified developer/);

  const shipped = page.getByRole("region", { name: "Shipped projects" });
  const project = shipped.getByTestId("shipped-projects").getByRole("listitem").filter({ hasText: team.title });
  await expect(project).toBeVisible();
  await expect(project.getByRole("link", { name: team.title })).toHaveAttribute("href", `/demos/${demoId}`);
  await expect(project).toContainText("Role: Owner");

  const reliability = page.getByRole("region", { name: "Reliability" });
  await expect(reliability.getByText("75%")).toBeVisible();
  await expect(reliability.getByRole("definition").first()).toHaveText("1"); // teams counted
  await expect(reliability).not.toContainText("Not enough data yet");

  // The teammate shows the same project with their slot role.
  await openProfile(page, ben.username);
  await expect(
    page.getByRole("region", { name: "Shipped projects" }).getByRole("listitem").filter({ hasText: team.title }),
  ).toContainText("Role: Frontend");
  await expect(page.getByTestId("verified-badge")).toHaveCount(0);

  // No user id, email or gate numbers in the HTML (which also carries the RSC payload).
  const html = await (await request.get(`/u/${ana.username}`)).text();
  expect(html).toContain(team.title);
  expect(html).not.toContain(ana.id);
  expect(html).not.toContain("@private.example.com");
  expect(html).not.toContain(String(SECRET_MERGED_PRS));
  expect(html).not.toContain(String(SECRET_CONTRIBUTIONS));
  expect(html).not.toContain(ben.id);
});

test("a developer without shipped projects or confirmations sees the empty states", async ({ page, db }) => {
  const dev = await seedUser(db, { prefix: "empty" });
  await openProfile(page, dev.username);

  await expect(page.getByRole("region", { name: "Shipped projects" }).getByText("No shipped projects yet")).toBeVisible();
  await expect(page.getByTestId("shipped-projects")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Reliability" }).getByText("Not enough data yet")).toBeVisible();
  await expect(page.getByTestId("verified-badge")).toHaveCount(0);
});

test("a single teammate's answer is not enough for a score (unshipped teams are not listed)", async ({ page, db }) => {
  const dev = await seedUser(db, { prefix: "half" });
  const mate = await seedUser(db, { prefix: "halfm" });
  const team = await seedTeam(db, { members: [dev, mate], status: "STARTED", weekendDate: PAST_SATURDAY });
  await seedConfirmation(db, team.teamId, mate.id, dev.id, true);

  await openProfile(page, dev.username);
  await expect(page.getByRole("region", { name: "Shipped projects" }).getByText("No shipped projects yet")).toBeVisible();
  await expect(page.getByRole("region", { name: "Reliability" }).getByText("Not enough data yet")).toBeVisible();
});

test("the public profile has no serious axe violations and fits 375px in both states", async ({ page, db }) => {
  test.slow();
  const ana = await seedUser(db, { prefix: "axe", gate: { status: "PASSED", mergedPrs: 42, contributions: 900 } });
  const ben = await seedUser(db, { prefix: "axeb" });
  const cara = await seedUser(db, { prefix: "axec" });
  const team = await seedTeam(db, {
    members: [ana, ben, cara],
    status: "SHIPPED",
    weekendDate: PAST_SATURDAY,
    title: `A rather long project title that has to wrap on a phone ${Date.now()}`,
  });
  await seedDemo(db, team.teamId, ana.id);
  await seedConfirmation(db, team.teamId, ben.id, ana.id, true);
  await seedConfirmation(db, team.teamId, cara.id, ana.id, false);
  const empty = await seedUser(db, { prefix: "axee" });

  await page.setViewportSize(PHONE);
  for (const username of [ana.username, empty.username]) {
    await openProfile(page, username);
    await expectNoSeriousAxeViolations(page);
    await expectNoHorizontalScroll(page);
  }
});
