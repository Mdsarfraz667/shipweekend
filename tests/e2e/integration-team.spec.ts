import "dotenv/config";
import type { Locator, Page } from "@playwright/test";
import { expect, test, type Pool } from "./db";
import { SLOW, expectNoHorizontalScroll, expectNoSeriousAxeViolations, signInAs } from "./helpers";
import { PAST_SATURDAY, seedDemo, seedTeam, seedUser, upcomingSaturday, type SeededUser } from "./seed";

// DemoSection and ParticipationSection mounted on /teams/[id] (item 2).
const PHONE = { width: 375, height: 812 };
const GALLERY_PAGE_SIZE = 12;
const VALID_DESCRIPTION = "A tool that tells your team who is blocked, every hour, all weekend long.";

test.beforeAll(async ({ request }) => {
  test.setTimeout(240_000);
  await request.get("/teams/warmup-unknown-id", { timeout: 120_000 });
  await request.get("/demos", { timeout: 120_000 });
});

function demoSection(page: Page): Locator {
  return page.getByTestId("demo-section");
}

/**
 * Accessible name of a confirm button. The teammate's name is in a visually hidden
 * span, which Chrome joins with a space ("Took part : ana").
 */
function confirmButtonName(label: "Took part" | "Did not take part", user: SeededUser): RegExp {
  return new RegExp(`^${label}\\s*: ${user.username}$`);
}

/** Gallery page (12 per page, newest first) on which `demoId` currently sits. */
async function galleryPageOf(db: Pool, demoId: string): Promise<number> {
  const { rows } = await db.query<{ n: string }>(
    `SELECT count(*) AS n FROM "Demo" d JOIN "Team" t ON t.id = d."teamId", "Demo" me
     WHERE me.id = $1 AND t.status = 'SHIPPED' AND (d."createdAt", d.id) > (me."createdAt", me.id)`,
    [demoId],
  );
  return Math.floor(Number(rows[0].n) / GALLERY_PAGE_SIZE) + 1;
}

function participationSection(page: Page): Locator {
  return page.getByRole("region", { name: "Who took part?" });
}

async function openTeam(page: Page, teamId: string) {
  await page.goto(`/teams/${teamId}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible(SLOW);
  await expect(demoSection(page).getByRole("heading", { level: 2, name: "Demo", exact: true })).toBeVisible();
}

/** Headings in <main> never skip a level going down (h1 → h3 would be invalid). */
async function expectValidHeadingOrder(page: Page) {
  const levels = await page
    .locator("main")
    .locator("h1, h2, h3, h4, h5, h6")
    .evaluateAll((nodes) => nodes.map((node) => Number(node.tagName.slice(1))));
  expect(levels[0]).toBe(1);
  expect(levels.filter((level) => level === 1)).toHaveLength(1);
  for (let i = 1; i < levels.length; i++) {
    expect(levels[i] - levels[i - 1], `heading order ${levels.join(",")}`).toBeLessThanOrEqual(1);
  }
}

async function setHiddenField(form: Locator, name: string, value: string) {
  await form.locator(`input[type="hidden"][name="${name}"]`).evaluate((input, v) => {
    (input as HTMLInputElement).value = v;
  }, value);
}

async function demoCount(db: Pool, teamId: string): Promise<number> {
  const { rows } = await db.query<{ n: string }>(`SELECT count(*) AS n FROM "Demo" WHERE "teamId" = $1`, [teamId]);
  return Number(rows[0].n);
}

async function confirmationCount(db: Pool, teamId: string, confirmerId: string, subjectId?: string) {
  const { rows } = await db.query<{ n: string }>(
    `SELECT count(*) AS n FROM "ParticipationConfirmation"
     WHERE "teamId" = $1 AND "confirmerId" = $2 AND ($3::text IS NULL OR "subjectId" = $3)`,
    [teamId, confirmerId, subjectId ?? null],
  );
  return Number(rows[0].n);
}

test.describe("demo form", () => {
  test("a member of a started team submits a demo through the form (invalid URL first) and it appears in /demos", async ({
    page,
    db,
  }) => {
    test.slow();
    const [owner, mate] = [await seedUser(db, { prefix: "downer" }), await seedUser(db, { prefix: "dmate" })];
    const team = await seedTeam(db, { members: [owner, mate], status: "STARTED", weekendDate: upcomingSaturday() });

    await signInAs(page, owner.username, "PASSED", { callbackUrl: `/teams/${team.teamId}`, timeout: SLOW.timeout });
    await openTeam(page, team.teamId);
    const section = demoSection(page);
    await expectValidHeadingOrder(page);
    await expectNoSeriousAxeViolations(page);

    // Invalid URL → field error, nothing saved, the typed values stay.
    const live = section.getByLabel("Live demo URL");
    await live.fill("http://insecure.example.com");
    await section.getByLabel("Repository URL").fill("https://github.com/example/integration");
    await section.getByLabel("What did you build?").fill(VALID_DESCRIPTION);
    await section.getByRole("button", { name: "Submit demo" }).click();
    await expect(live).toHaveAttribute("aria-invalid", "true", SLOW);
    await expect(section.getByText(/Enter a full https:\/\/ link/)).toBeVisible();
    await expect(section.getByLabel("What did you build?")).toHaveValue(VALID_DESCRIPTION);
    expect(await demoCount(db, team.teamId)).toBe(0);
    await expectNoSeriousAxeViolations(page);

    await live.fill("https://integration.example.com");
    await section.getByRole("button", { name: "Submit demo" }).click();
    await expect(section.getByRole("status").filter({ hasText: "Demo saved. It is live in the gallery." })).toBeVisible(SLOW);
    expect(await demoCount(db, team.teamId)).toBe(1);

    await page.setViewportSize(PHONE);
    await expectNoHorizontalScroll(page);

    // Parallel tests ship demos too, so look on the page where ours sits now.
    const { rows } = await db.query<{ id: string }>(`SELECT id FROM "Demo" WHERE "teamId" = $1`, [team.teamId]);
    await page.goto(`/demos?page=${await galleryPageOf(db, rows[0].id)}`);
    const card = page.getByTestId("demo-card").filter({ hasText: team.title });
    await expect(card).toBeVisible(SLOW);
    await expect(card.getByRole("link", { name: /Live demo/ })).toHaveAttribute("href", "https://integration.example.com");
  });

  test("a signed-in non-member and a signed-out visitor see no demo form", async ({ page, db }) => {
    test.slow();
    const [owner, mate] = [await seedUser(db, { prefix: "nowner" }), await seedUser(db, { prefix: "nmate" })];
    const outsider = await seedUser(db, { prefix: "nout" });
    const team = await seedTeam(db, { members: [owner, mate], status: "STARTED", weekendDate: upcomingSaturday() });

    // Signed out.
    await openTeam(page, team.teamId);
    await expect(demoSection(page).locator("form")).toHaveCount(0);
    await expect(demoSection(page).getByText("No demo yet")).toBeVisible();
    await expect(participationSection(page)).toHaveCount(0);
    await expect(page.getByRole("main").locator("form")).toHaveCount(0);
    await expectValidHeadingOrder(page);
    await expectNoSeriousAxeViolations(page);
    await page.setViewportSize(PHONE);
    await expectNoHorizontalScroll(page);

    // Signed in, not on the team.
    await signInAs(page, outsider.username, "PASSED", { callbackUrl: `/teams/${team.teamId}`, timeout: SLOW.timeout });
    await openTeam(page, team.teamId);
    await expect(page.getByText("You are viewing this team as a visitor")).toBeVisible();
    await expect(demoSection(page).locator("form")).toHaveCount(0);
    await expect(page.getByLabel("Live demo URL")).toHaveCount(0);
    await expect(participationSection(page)).toHaveCount(0);
  });

  test("a forged demo form for a team the user is not on is refused by the server", async ({ page, db }) => {
    test.slow();
    const member = await seedUser(db, { prefix: "fmem" });
    const mine = await seedTeam(db, { members: [member], status: "STARTED", weekendDate: upcomingSaturday() });
    const otherOwner = await seedUser(db, { prefix: "fother" });
    const theirs = await seedTeam(db, { members: [otherOwner], status: "STARTED", weekendDate: upcomingSaturday() });

    await signInAs(page, member.username, "PASSED", { callbackUrl: `/teams/${mine.teamId}`, timeout: SLOW.timeout });
    await openTeam(page, mine.teamId);
    const form = demoSection(page).locator("form");
    await form.getByLabel("Live demo URL").fill("https://forged.example.com");
    await form.getByLabel("Repository URL").fill("https://github.com/example/forged");
    await form.getByLabel("What did you build?").fill(VALID_DESCRIPTION);
    // Point the hidden teamId at someone else's team, as a hand-made request would.
    await setHiddenField(form, "teamId", theirs.teamId);
    await form.getByRole("button", { name: "Submit demo" }).click();

    await expect(form.getByRole("alert")).toHaveText("Only team members can submit the demo.", SLOW);
    expect(await demoCount(db, theirs.teamId)).toBe(0);
    expect(await demoCount(db, mine.teamId)).toBe(0);
    const { rows } = await db.query(`SELECT status FROM "Team" WHERE id = $1`, [theirs.teamId]);
    expect(rows[0].status).toBe("STARTED");
  });
});

test.describe("participation", () => {
  async function seedEndedTeam(db: Pool) {
    const viewer = await seedUser(db, { prefix: "pview" });
    const ben = await seedUser(db, { prefix: "pben" });
    const cara = await seedUser(db, { prefix: "pcara" });
    const team = await seedTeam(db, { members: [viewer, ben, cara], status: "SHIPPED", weekendDate: PAST_SATURDAY });
    await seedDemo(db, team.teamId, viewer.id);
    return { viewer, ben, cara, team };
  }

  function teammateRow(page: Page, user: SeededUser): Locator {
    return participationSection(page).getByRole("listitem").filter({ hasText: user.username });
  }

  test("after the weekend a member confirms a teammate once; no control for themself or a second time", async ({
    page,
    db,
  }) => {
    test.slow();
    const { viewer, ben, cara, team } = await seedEndedTeam(db);
    await signInAs(page, viewer.username, "PASSED", { callbackUrl: `/teams/${team.teamId}`, timeout: SLOW.timeout });
    await openTeam(page, team.teamId);

    const section = participationSection(page);
    await expect(section).toBeVisible();
    // Only the other two members are listed; the viewer has no row and no control.
    await expect(section.getByRole("listitem")).toHaveCount(2);
    await expect(teammateRow(page, viewer)).toHaveCount(0);
    await expect(section.getByRole("button", { name: new RegExp(viewer.username) })).toHaveCount(0);
    await expectValidHeadingOrder(page);
    await expectNoSeriousAxeViolations(page);

    await teammateRow(page, ben).getByRole("button", { name: confirmButtonName("Took part", ben) }).click();
    await expect(teammateRow(page, ben).getByText("You answered: took part")).toBeVisible(SLOW);
    await expect(teammateRow(page, ben).getByRole("button")).toHaveCount(0);
    expect(await confirmationCount(db, team.teamId, viewer.id, ben.id)).toBe(1);

    // After a reload the answer is still final: no buttons for Ben, Cara still open.
    await page.reload();
    await expect(teammateRow(page, ben).getByText("You answered: took part")).toBeVisible(SLOW);
    await expect(teammateRow(page, ben).getByRole("button")).toHaveCount(0);
    await expect(teammateRow(page, cara).getByRole("button", { name: confirmButtonName("Did not take part", cara) })).toBeVisible();
    await expectNoSeriousAxeViolations(page);
    await page.setViewportSize(PHONE);
    await expectNoHorizontalScroll(page);
  });

  test("forged confirm forms (second answer, self, other team) are refused by the server", async ({ page, db }) => {
    test.slow();
    const { viewer, ben, cara, team } = await seedEndedTeam(db);
    const strangers = await seedEndedTeam(db);
    await signInAs(page, viewer.username, "PASSED", { callbackUrl: `/teams/${team.teamId}`, timeout: SLOW.timeout });
    await openTeam(page, team.teamId);

    await teammateRow(page, ben).getByRole("button", { name: confirmButtonName("Took part", ben) }).click();
    await expect(teammateRow(page, ben).getByText("You answered: took part")).toBeVisible(SLOW);

    const caraForm = teammateRow(page, cara).locator("form");
    const message = caraForm.getByRole("status");
    /** Rewrites the hidden fields (as a hand-made request would) and submits Cara's form. */
    const submitForged = async (fields: { teamId?: string; subjectId?: string }) => {
      await setHiddenField(caraForm, "teamId", fields.teamId ?? team.teamId);
      await setHiddenField(caraForm, "subjectId", fields.subjectId ?? cara.id);
      await caraForm.getByRole("button", { name: confirmButtonName("Did not take part", cara) }).click();
    };

    // A second answer about Ben, sent through Cara's form.
    await submitForged({ subjectId: ben.id });
    await expect(message).toHaveText("You have already answered for this teammate.", SLOW);
    expect(await confirmationCount(db, team.teamId, viewer.id, ben.id)).toBe(1);

    // About themself.
    await submitForged({ subjectId: viewer.id });
    await expect(message).toHaveText("You cannot confirm your own participation.", SLOW);

    // For a team the viewer is not on.
    await submitForged({ teamId: strangers.team.teamId });
    await expect(message).toHaveText("Only members of this team can confirm participation.", SLOW);

    expect(await confirmationCount(db, team.teamId, viewer.id)).toBe(1);
    expect(await confirmationCount(db, strangers.team.teamId, viewer.id)).toBe(0);
    const { rows } = await db.query<{ tookpart: boolean }>(
      `SELECT "tookPart" AS tookpart FROM "ParticipationConfirmation" WHERE "teamId" = $1 AND "subjectId" = $2`,
      [team.teamId, ben.id],
    );
    expect(rows.map((r) => r.tookpart)).toEqual([true]);
  });

  test("during the weekend members see when confirming opens; visitors see no section", async ({ page, db }) => {
    test.slow();
    const [owner, mate] = [await seedUser(db, { prefix: "wown" }), await seedUser(db, { prefix: "wmate" })];
    const team = await seedTeam(db, { members: [owner, mate], status: "STARTED", weekendDate: upcomingSaturday() });
    await signInAs(page, owner.username, "PASSED", { callbackUrl: `/teams/${team.teamId}`, timeout: SLOW.timeout });
    await openTeam(page, team.teamId);
    const section = participationSection(page);
    await expect(section.getByText(/Confirming opens after the weekend/)).toBeVisible();
    await expect(section.getByRole("button")).toHaveCount(0);
  });
});
