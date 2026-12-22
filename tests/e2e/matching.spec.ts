import "dotenv/config";
import type { Page } from "@playwright/test";
import { expect, test, type Pool } from "./db";
import { SLOW, expectNoAxeViolations, expectNoHorizontalScroll, expectPageStructure, signInAs, uniqueUsername } from "./helpers";
import { uniqueTag } from "./join-helpers";
import {
  completeProfile,
  seedJoinRequest,
  seedRoleSlot,
  seedTeam,
  seedUser,
  upcomingSaturday,
  type SeededTeam,
  type SeededUser,
} from "./seed";

// Explainable teammate matching (F-12). Ideas and profiles are seeded with plain SQL;
// the seeded idea's stack is ["typescript", "postgres"] (see seedTeam).
test.describe.configure({ timeout: 180_000 });

const NARROW = { width: 320, height: 800 };
const PASSED = { status: "PASSED", mergedPrs: 42, contributions: 900 } as const;

type Scenario = { owner: SeededUser; team: SeededTeam; tag: string; backend: string; designer: string };

/** Owner (Berlin, Expert) with a FORMING idea and two open roles whose names carry a unique tag for the role filter. */
async function seedScenario(db: Pool): Promise<Scenario> {
  const tag = uniqueTag("fit");
  const owner = await seedUser(db, { prefix: "fown", gate: PASSED });
  await completeProfile(db, owner.id, { skills: ["typescript"], level: "EXPERT", timezone: "Europe/Berlin" });
  const team = await seedTeam(db, { members: [owner], status: "FORMING", weekendDate: upcomingSaturday() });
  const backend = `Backend ${tag}`;
  const designer = `Designer ${tag}`;
  await seedRoleSlot(db, team.ideaId, designer, 0);
  await seedRoleSlot(db, team.ideaId, backend, 1);
  return { owner, team, tag, backend, designer };
}

/** A developer who knows Go (not in the stack), in Lisbon: Strong fit for Backend, Partial fit for Designer. */
async function seedDeveloper(db: Pool, prefix: string): Promise<SeededUser> {
  const user = await seedUser(db, { prefix, gate: PASSED });
  await completeProfile(db, user.id, { skills: ["go"], level: "ADVANCED", timezone: "Europe/Lisbon" });
  return user;
}

async function openIdea(page: Page, team: SeededTeam): Promise<void> {
  await page.goto(`/ideas/${team.ideaId}`);
  await expect(page.getByRole("heading", { level: 1, name: team.title })).toBeVisible(SLOW);
}

async function expectNoOverflowAt320(page: Page): Promise<void> {
  await page.setViewportSize(NARROW);
  await expectNoHorizontalScroll(page);
}

test("browse card shows the viewer's best open role and its reasons", async ({ page, db }) => {
  const { team, tag, backend } = await seedScenario(db);
  const viewer = await seedDeveloper(db, "fview");
  await signInAs(page, viewer.username, "PASSED", { callbackUrl: `/ideas?role=${tag}`, timeout: SLOW.timeout });

  const card = page.getByRole("article", { name: team.title });
  await expect(card).toBeVisible(SLOW);
  const fit = card.getByTestId("idea-fit");
  // Best role wins over slot order: Designer (slot 0) is only Partial, Backend is Strong.
  await expect(fit.getByText(`Strong fit for ${backend}`)).toBeVisible();
  const reasons = fit.getByRole("listitem");
  await expect(reasons).toHaveCount(4);
  await expect(reasons.nth(0)).toHaveText("You know none of the 2 stack technologies. Missing: TypeScript, PostgreSQL.");
  await expect(reasons.nth(3)).toHaveText("12 hours of shared daytime with the owner (Europe/Berlin).");
  await expect(page.getByTestId("fit-complete-profile")).toHaveCount(0);

  await expectNoAxeViolations(page, "/ideas (fit)");
  await expectNoOverflowAt320(page);
});

test("idea page shows one fit block per open role, as headings with reason lists", async ({ page, db }) => {
  const { team, backend, designer } = await seedScenario(db);
  const viewer = await seedDeveloper(db, "fview");
  await signInAs(page, viewer.username, "PASSED", { callbackUrl: `/ideas/${team.ideaId}`, timeout: SLOW.timeout });
  await openIdea(page, team);

  const section = page.getByRole("region", { name: "How you fit" });
  await expect(section.getByRole("heading", { level: 2, name: "How you fit" })).toBeVisible();
  const headings = section.getByRole("heading", { level: 3 });
  await expect(headings).toHaveText([`Partial fit for ${designer}`, `Strong fit for ${backend}`]);
  await expect(section.getByTestId("role-fit").nth(1).getByRole("listitem")).toContainText([
    "You know none of the 2 stack technologies",
    `For the ${backend} role you bring: Go.`,
    "Advanced; the owner is Expert.",
    "12 hours of shared daytime",
  ]);

  await expectPageStructure(page, new RegExp(team.title));
  await expectNoAxeViolations(page, "/ideas/[id] (fit)");
  await expectNoOverflowAt320(page);
});

test("the owner sees why a pending requester fits; another signed-in user does not", async ({ browser, page, db }) => {
  const { owner, team, backend } = await seedScenario(db);
  const requester = await seedDeveloper(db, "freq");
  const { rows } = await db.query<{ id: string }>(`SELECT id FROM "RoleSlot" WHERE "ideaId" = $1 AND name = $2`, [
    team.ideaId,
    backend,
  ]);
  await seedJoinRequest(db, { ideaId: team.ideaId, roleSlotId: rows[0].id, userId: requester.id, message: "Backend please." });

  await signInAs(page, owner.username, "PASSED", { callbackUrl: `/ideas/${team.ideaId}`, timeout: SLOW.timeout });
  await openIdea(page, team);
  const request = page.getByRole("listitem", { name: new RegExp(requester.username) });
  const fit = request.getByTestId("requester-fit");
  await expect(fit.getByText(`Strong fit for ${backend}`)).toBeVisible(SLOW);
  await expect(fit.getByRole("listitem")).toContainText([
    "Knows none of the 2 stack technologies",
    `For the ${backend} role they bring: Go.`,
    "Advanced; you are Expert.",
    "12 hours of shared daytime with you; they are in Europe/Lisbon.",
  ]);
  // The owner gets no "How you fit" for their own idea.
  await expect(page.getByRole("region", { name: "How you fit" })).toHaveCount(0);
  await expectNoAxeViolations(page, "/ideas/[id] (owner, requester fit)");
  await expectNoOverflowAt320(page);

  const otherContext = await browser.newContext();
  try {
    const other = await otherContext.newPage();
    const stranger = await seedDeveloper(db, "fothr");
    await signInAs(other, stranger.username, "PASSED", { callbackUrl: `/ideas/${team.ideaId}`, timeout: SLOW.timeout });
    await openIdea(other, team);
    await expect(other.getByRole("region", { name: "How you fit" })).toBeVisible();
    await expect(other.getByTestId("requester-fit")).toHaveCount(0);
    await expect(other.getByText("Backend please.")).toHaveCount(0);
  } finally {
    await otherContext.close();
  }
});

test("a viewer without a completed profile is asked to complete it", async ({ page, db }) => {
  const { team, tag } = await seedScenario(db);
  await signInAs(page, uniqueUsername("fnew"), "PASSED", { callbackUrl: `/ideas/${team.ideaId}`, timeout: SLOW.timeout });
  await openIdea(page, team);

  const section = page.getByRole("region", { name: "How you fit" });
  await expect(section).toContainText("Complete your profile to see how you fit.");
  const link = section.getByRole("link", { name: "Complete your profile" });
  await expect(link).toHaveAttribute("href", `/onboarding?next=${encodeURIComponent(`/ideas/${team.ideaId}`)}`);
  await expect(page.getByTestId("role-fit")).toHaveCount(0);
  await expectNoAxeViolations(page, "/ideas/[id] (incomplete profile)");

  await page.goto(`/ideas?role=${tag}`);
  await expect(page.getByRole("article", { name: team.title })).toBeVisible(SLOW);
  await expect(page.getByTestId("fit-complete-profile")).toContainText("Complete your profile to see how you fit.");
  await expect(page.getByTestId("idea-fit")).toHaveCount(0);
  await expectNoAxeViolations(page, "/ideas (incomplete profile)");
  await expectNoOverflowAt320(page);
});

test("a signed-out visitor sees nothing about fit", async ({ page, db }) => {
  const { team, tag } = await seedScenario(db);

  await page.goto(`/ideas?role=${tag}`);
  await expect(page.getByRole("article", { name: team.title })).toBeVisible(SLOW);
  await expect(page.getByTestId("idea-fit")).toHaveCount(0);
  await expect(page.getByTestId("fit-complete-profile")).toHaveCount(0);

  await openIdea(page, team);
  await expect(page.getByRole("region", { name: "How you fit" })).toHaveCount(0);
  await expect(page.getByText(/fit for/)).toHaveCount(0);
  await expectNoOverflowAt320(page);
});
