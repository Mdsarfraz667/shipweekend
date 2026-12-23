import "dotenv/config";
import type { Browser, Locator, Page } from "@playwright/test";
import { expect, test, type Pool } from "./db";
import {
  SLOW,
  expectNoAxeViolations,
  expectNoHorizontalScroll,
  expectPageStructure,
  expectVisibleFocus,
  signInAs,
  uniqueUsername,
  type TestGate,
} from "./helpers";
import { joinForm, signedInContext } from "./join-helpers";
import {
  PAST_SATURDAY,
  seedConfirmation,
  seedDemo,
  seedJoinRequest,
  seedRoleSlot,
  seedTask,
  seedTeam,
  seedUser,
  upcomingSaturday,
  type SeededUser,
} from "./seed";

/*
 * Accessibility pass over every route (docs/notes/11d-a11y.md).
 *
 * Each route is checked in its main states. A check runs axe with the WCAG 2.0/2.1
 * A + AA tags and fails on a violation of ANY impact, asserts no horizontal scroll,
 * one h1, no skipped heading level, the landmarks and the page title. The desktop
 * project checks at 1280 and 768 px; the phone project at 390, 375 and 320 px.
 */

const DESKTOP_WIDTHS = [1280, 768] as const;
const PHONE_WIDTHS = [390, 375, 320] as const;
const VIEWPORT_HEIGHT = 900;

/** A title with one long unbroken token, to prove long words wrap at 320 px. */
const LONG_TITLE = "Weekend-supercalifragilisticexpialidocious-toolkit";
const LONG_REPO_URL = "https://github.com/example-organisation/a-very-long-repository-name-for-wrapping-checks";

type World = {
  owner: SeededUser;
  member: SeededUser;
  requester: SeededUser;
  outsider: SeededUser;
  failer: SeededUser;
  pastMember: SeededUser;
  forming: { ideaId: string; teamId: string; title: string };
  started: { ideaId: string; teamId: string; title: string };
  shipped: { ideaId: string; teamId: string; title: string; demoId: string };
};

const PASSING = { status: "PASSED", mergedPrs: 40, contributions: 500 } as const;
const FAILING = { status: "FAILED", mergedPrs: 2, contributions: 10 } as const;

let worldPromise: Promise<World> | undefined;

/** Seeds once per worker: a forming team with requests, a started team, a shipped past team. */
function world(db: Pool): Promise<World> {
  worldPromise ??= seedWorld(db);
  return worldPromise;
}

async function seedWorld(db: Pool): Promise<World> {
  const [owner, member, requester, outsider, failer, pastMember] = await Promise.all([
    seedUser(db, { prefix: "a11yo", gate: PASSING }),
    seedUser(db, { prefix: "a11ym", gate: PASSING }),
    seedUser(db, { prefix: "a11yr", gate: PASSING }),
    seedUser(db, { prefix: "a11yx", gate: PASSING }),
    seedUser(db, { prefix: "a11yf", gate: FAILING }),
    seedUser(db, { prefix: "a11yp", gate: PASSING }),
  ]);

  // Forming team: owner + member (Frontend), two open roles, one pending request.
  const forming = await seedTeam(db, {
    members: [owner, member],
    status: "FORMING",
    weekendDate: upcomingSaturday(),
    title: LONG_TITLE,
  });
  await db.query(`UPDATE "Team" SET goal = NULL, "repoUrl" = $1 WHERE id = $2`, [LONG_REPO_URL, forming.teamId]);
  const backend = await seedRoleSlot(db, forming.ideaId, "Backend", 1);
  await seedRoleSlot(db, forming.ideaId, "Design", 2);
  await seedJoinRequest(db, {
    ideaId: forming.ideaId,
    roleSlotId: backend,
    userId: requester.id,
    message: "I have shipped three weekend projects with Postgres.",
  });

  // Started team this weekend (demo form open), with tasks and an update.
  const started = await seedTeam(db, { members: [owner, member], status: "STARTED", weekendDate: upcomingSaturday() });
  await seedTask(db, { teamId: started.teamId, title: "Set up the database", createdById: owner.id, assigneeId: member.id });
  await seedTask(db, { teamId: started.teamId, title: "Write the landing copy", createdById: member.id, done: true });
  await db.query(
    `INSERT INTO "ProgressUpdate" (id, "teamId", "authorId", body, "createdAt")
     VALUES ($1, $2, $3, 'Auth works end to end.', now() AT TIME ZONE 'UTC')`,
    [`e2e_upd_${started.teamId}`, started.teamId, member.id],
  );

  // Shipped team from a past weekend: demo in the gallery, participation open, one answer given.
  const shipped = await seedTeam(db, { members: [owner, pastMember, member], status: "SHIPPED", weekendDate: PAST_SATURDAY });
  const demoId = await seedDemo(db, shipped.teamId, owner.id);
  await seedConfirmation(db, shipped.teamId, member.id, pastMember.id, true);

  return { owner, member, requester, outsider, failer, pastMember, forming, started, shipped: { ...shipped, demoId } };
}

/** Runs the full check at every width of the current project, then restores the viewport. */
async function audit(page: Page, isMobile: boolean, title: RegExp): Promise<void> {
  const original = page.viewportSize();
  await expectPageStructure(page, title);
  for (const width of isMobile ? PHONE_WIDTHS : DESKTOP_WIDTHS) {
    await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
    await expectNoHorizontalScroll(page);
    await expectNoAxeViolations(page, `${page.url()} at ${width}px`);
  }
  if (original) await page.setViewportSize(original);
}

async function visit(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible(SLOW);
}

const titleOf = (text: string) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} · ShipWeekend$`);

async function as(browser: Browser, user: SeededUser, gate: TestGate, path: string) {
  const session = await signedInContext(browser, user.username, gate, path);
  await expect(session.page.getByRole("heading", { level: 1 })).toBeVisible(SLOW);
  return session;
}

test.describe("signed out", () => {
  test("public pages, filtered-empty and out-of-range states", async ({ page, db, isMobile }) => {
    test.setTimeout(240_000);
    const w = await world(db);
    const pages: Array<[string, RegExp]> = [
      ["/", /^ShipWeekend$/],
      ["/signin", titleOf("Sign in")],
      ["/ideas", titleOf("Browse ideas")],
      ["/ideas?skill=no-such-skill-a11y", titleOf("Browse ideas")],
      [`/ideas/${w.forming.ideaId}`, titleOf(LONG_TITLE)],
      [`/teams/${w.forming.teamId}`, titleOf(`Team · ${LONG_TITLE}`)],
      [`/teams/${w.shipped.teamId}`, titleOf(`Team · ${w.shipped.title}`)],
      ["/demos", titleOf("Shipped demos")],
      ["/demos?page=9999", titleOf("Shipped demos (page 9999)")],
      [`/demos/${w.shipped.demoId}`, titleOf(w.shipped.title)],
      [`/u/${w.owner.username}`, titleOf(`${w.owner.username} (@${w.owner.username})`)],
    ];
    for (const [path, title] of pages) {
      await visit(page, path);
      await audit(page, isMobile, title);
    }
    await expect(page.getByRole("region", { name: "Reliability" })).toBeVisible();
  });

  test("not-found pages", async ({ page, isMobile }) => {
    test.setTimeout(180_000);
    const pages: Array<[string, RegExp]> = [
      ["/no-such-page-a11y", titleOf("Not found")],
      ["/ideas/no-such-idea", titleOf("Idea not found")],
      ["/teams/no-such-team", titleOf("Team not found")],
      ["/demos/no-such-demo", titleOf("Demo not found")],
      ["/u/no-such-user-a11y", titleOf("Developer not found")],
    ];
    for (const [path, title] of pages) {
      await visit(page, path);
      await audit(page, isMobile, title);
    }
  });

  test("sign-in validation error is announced and focused", async ({ page, isMobile }) => {
    await visit(page, "/signin");
    const username = page.getByLabel("Username");
    await expect(page.getByRole("button", { name: "Sign in for testing" })).toBeEnabled();
    await page.getByRole("button", { name: "Sign in for testing" }).click();
    await expect(username).toHaveAttribute("aria-invalid", "true", SLOW);
    await expect(username).toBeFocused();
    await audit(page, isMobile, titleOf("Sign in"));
  });
});

test.describe("signed in", () => {
  test("owner: idea with pending requests, edit, team (forming), profile, post an idea", async ({ browser, db, isMobile }) => {
    test.setTimeout(300_000);
    const w = await world(db);
    const { context, page } = await as(browser, w.owner, "PASSED", `/ideas/${w.forming.ideaId}`);
    try {
      await expect(page.getByRole("region", { name: /Join requests/ })).toContainText(w.requester.username);
      await audit(page, isMobile, titleOf(LONG_TITLE));

      await visit(page, `/ideas/${w.forming.ideaId}/edit`);
      await audit(page, isMobile, titleOf("Edit idea"));

      await visit(page, `/ideas/${w.started.ideaId}/edit`);
      await expect(page.getByRole("heading", { level: 1, name: "This idea can no longer be edited" })).toBeVisible();
      await audit(page, isMobile, titleOf("Edit idea"));

      await visit(page, `/teams/${w.forming.teamId}`);
      await expect(page.getByRole("button", { name: "Start the team" })).toBeDisabled();
      await audit(page, isMobile, titleOf(`Team · ${LONG_TITLE}`));

      await visit(page, "/settings/profile");
      await audit(page, isMobile, titleOf("Profile settings"));

      await visit(page, `/u/${w.owner.username}`);
      await expect(page.getByRole("link", { name: "Edit profile" })).toBeVisible();
      await audit(page, isMobile, titleOf(`${w.owner.username} (@${w.owner.username})`));

      await visit(page, "/ideas/new");
      await expect(page.getByRole("button", { name: "Add a role" })).toBeVisible(SLOW);
      await audit(page, isMobile, titleOf("Post an idea"));

      // Validation state: an empty submit focuses the first invalid field.
      await page.getByRole("button", { name: "Post idea" }).click();
      const title = page.getByRole("textbox", { name: "Title", exact: true });
      await expect(title).toHaveAttribute("aria-invalid", "true", SLOW);
      await expect(title).toBeFocused();
      await audit(page, isMobile, titleOf("Post an idea"));
    } finally {
      await context.close();
    }
  });

  test("member: idea page and started team with tasks, updates and the demo form", async ({ browser, db, isMobile }) => {
    test.setTimeout(240_000);
    const w = await world(db);
    const { context, page } = await as(browser, w.member, "PASSED", `/ideas/${w.forming.ideaId}`);
    try {
      await expect(joinForm(page)).toHaveCount(0);
      await audit(page, isMobile, titleOf(LONG_TITLE));

      await visit(page, `/teams/${w.started.teamId}`);
      await expect(page.getByRole("checkbox", { name: "Set up the database" })).toBeVisible();
      await expect(page.getByTestId("demo-section").getByRole("button", { name: "Submit demo" })).toBeVisible();
      await audit(page, isMobile, titleOf(`Team · ${w.started.title}`));

      // Demo validation state: errors are tied to the fields and the first one gets focus.
      await page.getByTestId("demo-section").getByRole("button", { name: "Submit demo" }).click();
      const live = page.getByLabel("Live demo URL");
      await expect(live).toHaveAttribute("aria-invalid", "true", SLOW);
      await expect(live).toBeFocused();
      await audit(page, isMobile, titleOf(`Team · ${w.started.title}`));
    } finally {
      await context.close();
    }
  });

  test("past-weekend member: participation and the closed demo", async ({ browser, db, isMobile }) => {
    test.setTimeout(180_000);
    const w = await world(db);
    const { context, page } = await as(browser, w.pastMember, "PASSED", `/teams/${w.shipped.teamId}`);
    try {
      await expect(page.getByRole("region", { name: "Who took part?" })).toBeVisible();
      await audit(page, isMobile, titleOf(`Team · ${w.shipped.title}`));
    } finally {
      await context.close();
    }
  });

  test("requester: own pending request", async ({ browser, db, isMobile }) => {
    const w = await world(db);
    const { context, page } = await as(browser, w.requester, "PASSED", `/ideas/${w.forming.ideaId}`);
    try {
      await expect(page.getByRole("region", { name: "Your request" })).toContainText("Pending");
      await audit(page, isMobile, titleOf(LONG_TITLE));
    } finally {
      await context.close();
    }
  });

  test("non-member: join form, its validation state, and the team as a visitor", async ({ browser, db, isMobile }) => {
    test.setTimeout(180_000);
    const w = await world(db);
    const { context, page } = await as(browser, w.outsider, "PASSED", `/ideas/${w.forming.ideaId}`);
    try {
      const form = joinForm(page);
      await expect(form).toBeVisible();
      await audit(page, isMobile, titleOf(LONG_TITLE));

      // No role chosen: the error is tied to the radios and the first radio gets focus.
      // Submitted by keyboard: after audit() has resized the phone-emulated viewport, pointer
      // clicks on the Linux CI runner land on the fields above the button (it is not covered).
      // The pointer click at phone width is covered by sendJoinRequest in join-helpers.ts.
      await form.getByRole("button", { name: "Send request" }).press("Enter");
      const firstRole = form.getByRole("radio").first();
      await expect(form.getByRole("radiogroup", { name: /Role/ })).toHaveAttribute("aria-invalid", "true", SLOW);
      await expect(firstRole).toBeFocused();
      await audit(page, isMobile, titleOf(LONG_TITLE));

      await visit(page, `/teams/${w.forming.teamId}`);
      await expect(page.getByRole("note")).toContainText("visitor");
      await audit(page, isMobile, titleOf(`Team · ${LONG_TITLE}`));
    } finally {
      await context.close();
    }
  });

  test("gate-failing user: idea page, post page and profile gate table", async ({ browser, db, isMobile }) => {
    test.setTimeout(180_000);
    const w = await world(db);
    const { context, page } = await as(browser, w.failer, "FAILED", `/ideas/${w.forming.ideaId}`);
    try {
      await expect(page.getByRole("region", { name: "GitHub experience required" })).toBeVisible();
      await audit(page, isMobile, titleOf(LONG_TITLE));

      await visit(page, "/ideas/new");
      await expect(page.getByRole("region", { name: /GitHub/ })).toBeVisible();
      await audit(page, isMobile, titleOf("Post an idea"));

      await visit(page, "/settings/profile");
      await expect(page.getByRole("table")).toBeVisible();
      await audit(page, isMobile, titleOf("Profile settings"));
    } finally {
      await context.close();
    }
  });

  test("new user: onboarding and its error summary", async ({ page, isMobile }) => {
    test.setTimeout(180_000);
    await signInAs(page, uniqueUsername("a11yn"), "UNCHECKED", { callbackUrl: "/onboarding", timeout: SLOW.timeout });
    await expect(page.getByRole("heading", { level: 1, name: "Set up your developer profile" })).toBeVisible(SLOW);
    await audit(page, isMobile, titleOf("Set up your profile"));

    await page.getByRole("button", { name: "Save and continue" }).click();
    const summary = page.getByRole("alert").filter({ hasText: "Skills" });
    await expect(summary).toBeFocused(SLOW);
    await audit(page, isMobile, titleOf("Set up your profile"));
  });
});

/** Presses Tab until `target` has focus, checking a visible focus indicator at every stop. */
async function tabTo(page: Page, target: Locator, maxPresses = 80): Promise<void> {
  for (let presses = 0; presses < maxPresses; presses++) {
    await page.keyboard.press("Tab");
    await expectVisibleFocus(page);
    if (await target.evaluate((element) => element === document.activeElement)) return;
  }
  throw new Error(`Could not reach ${target} with ${maxPresses} Tab presses`);
}

test("keyboard only: sign in, post an idea, and send a join request", async ({ browser, page, isMobile }) => {
  test.skip(isMobile, "keyboard navigation is checked on desktop");
  test.setTimeout(300_000);
  const owner = uniqueUsername("kbo");
  const title = `Keyboard idea ${Date.now().toString(36)}`;

  // Sign in: /ideas/new sends a signed-out visitor to /signin with a callbackUrl.
  await page.goto("/ideas/new");
  await expect(page).toHaveURL(/\/signin\?callbackUrl=/, SLOW);
  await expect(page.getByRole("heading", { level: 1, name: "Sign in to ShipWeekend" })).toBeVisible(SLOW);
  await tabTo(page, page.getByLabel("Username"));
  await page.keyboard.type(owner);
  await tabTo(page, page.getByRole("button", { name: "Sign in for testing" }));
  await expect(page.getByLabel("Passes the GitHub gate")).toBeChecked();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("current-user")).toContainText(owner, SLOW);
  await expect(page.getByRole("heading", { level: 1, name: "Post an idea" })).toBeVisible(SLOW);
  await expect(page.getByRole("button", { name: "Add a role" })).toBeVisible(SLOW);

  // Post an idea with the keyboard only.
  await tabTo(page, page.getByRole("textbox", { name: "Title", exact: true }));
  await page.keyboard.type(title);
  await page.keyboard.press("Tab");
  await page.keyboard.type("Weekend teams lose track of who builds what, so nothing ships by Sunday.");
  await page.keyboard.press("Tab");
  await page.keyboard.type("typescript, postgres");
  await page.keyboard.press("Tab");
  const weekend = page.getByRole("combobox", { name: "Weekend", exact: true });
  await expect(weekend).toBeFocused();
  // Type-ahead on the focused select picks the first "Sat …" option (arrow keys open a popup on macOS).
  await page.keyboard.type("S");
  await expect(weekend).not.toHaveValue("");
  await tabTo(page, page.getByRole("textbox", { name: "Role 1", exact: true }));
  await page.keyboard.type("Frontend");
  await tabTo(page, page.getByRole("button", { name: "Add a role" }));
  await page.keyboard.press("Enter");
  // "Add a role" moves focus into the new row.
  await expect(page.getByRole("textbox", { name: "Role 2", exact: true })).toBeFocused();
  await page.keyboard.type("Backend");
  await tabTo(page, page.getByRole("button", { name: "Post idea" }));
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible(SLOW);
  const ideaPath = new URL(page.url()).pathname;

  // A second developer reaches and uses the join form with the keyboard only.
  const joiner = await browser.newContext();
  try {
    const p = await joiner.newPage();
    await p.goto(ideaPath);
    await expect(p.getByRole("heading", { level: 1, name: title })).toBeVisible(SLOW);
    await tabTo(p, p.getByRole("link", { name: "Sign in to request" }));
    await p.keyboard.press("Enter");
    await expect(p).toHaveURL(/\/signin\?callbackUrl=/, SLOW);
    await expect(p.getByRole("heading", { level: 1, name: "Sign in to ShipWeekend" })).toBeVisible(SLOW);
    await tabTo(p, p.getByLabel("Username"));
    await p.keyboard.type(uniqueUsername("kbj"));
    await tabTo(p, p.getByRole("button", { name: "Sign in for testing" }));
    await p.keyboard.press("Enter");
    const form = joinForm(p);
    await expect(form).toBeVisible(SLOW);

    await tabTo(p, form.getByRole("radio", { name: "Frontend" }));
    await p.keyboard.press("ArrowDown"); // radio group: arrows move the choice
    await expect(form.getByRole("radio", { name: "Backend" })).toBeChecked();
    await p.keyboard.press("Tab");
    await expect(form.getByLabel("Message (optional)")).toBeFocused();
    await p.keyboard.type("I can take the API all weekend.");
    await tabTo(p, form.getByRole("button", { name: "Send request" }));
    await p.keyboard.press("Enter");

    // The outcome is announced: focus moves to the new request status, which says what happened.
    const outcome = p.getByTestId("join-request-outcome");
    await expect(outcome).toBeFocused(SLOW);
    await expect(outcome).toContainText("Request sent");
    await expect(p.getByRole("region", { name: "Your request" })).toContainText("Pending");
    await expect(p.getByRole("region", { name: "Your request" })).toContainText("Backend");
  } finally {
    await joiner.close();
  }
});
