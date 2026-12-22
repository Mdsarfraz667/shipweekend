import "dotenv/config";
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { expect, test } from "./db";
import { SLOW, signInAs, uniqueUsername } from "./helpers";
import {
  joinForm,
  pendingRequest,
  postIdea,
  requestRole,
  roleRow,
  signedInContext,
  uniqueTag,
} from "./join-helpers";
import { PAST_SATURDAY } from "./seed";

/*
 * The whole product, end to end, on both projects (desktop 1280x800, phone 390x844).
 *
 * Test 1 runs entirely through the UI: test sign-in (mocked GitHub), one browser
 * context per person. The database is only READ, to assert that refused writes
 * really wrote nothing.
 *
 * Test 2 needs the weekend to be over (confirming participation opens only after
 * the weekend ends, and test 1 could only post an idea for an UPCOMING weekend,
 * which is also what lets it submit the demo). Waiting for a real weekend to pass
 * is impossible in a test, so ONE step goes through the database: the idea's
 * `weekendDate` is moved to a past Saturday with plain SQL. Everything after that
 * (confirming teammates, reading the reliability card) is again through the UI.
 *
 * The two tests share the team built in test 1, so they run in serial mode (test 2
 * is skipped if test 1 fails). Each step waits on what the user would see; there are
 * no fixed sleeps. The timeout is raised because one test drives five browser
 * sessions through ~25 server actions on a dev server shared with parallel tests.
 */
test.describe.configure({ mode: "serial", timeout: 360_000 });

type Flow = {
  ideaId: string;
  teamId: string;
  title: string;
  owner: string;
  alice: string;
  bob: string;
};

let flow: Flow | undefined;

const GOAL = "post an idea and find a team in one evening";
const DEMO_DESCRIPTION = "A board that shows every weekend team who is blocked and what ships next.";

async function closeAll(contexts: BrowserContext[]): Promise<void> {
  await Promise.all(contexts.map((context) => context.close()));
}

/** Signs in from the header's "Sign in" link (no destination) and completes onboarding if asked. */
async function signInFromHeader(page: Page, username: string): Promise<void> {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/signin$/, SLOW);
  await signInAs(page, username, "PASSED", { timeout: SLOW.timeout });
  if (/\/onboarding/.test(page.url())) {
    await expect(page.getByRole("heading", { name: "Set up your developer profile" })).toBeVisible(SLOW);
    await page.getByLabel("Bio").fill("I post weekend ideas and ship them with strangers.");
    await page.getByRole("checkbox", { name: "TypeScript" }).check();
    await page.getByLabel("Experience level").selectOption("ADVANCED");
    await page.getByLabel("Time zone").selectOption("Europe/Berlin");
    await page.getByLabel("Weekend availability").selectOption("SATURDAY_ONLY");
    await page.getByRole("button", { name: "Save and continue" }).click();
    await expect(page).not.toHaveURL(/\/onboarding/, SLOW);
  }
}

function mainNav(page: Page): Locator {
  return page.getByRole("navigation", { name: "Main" });
}

async function openTeam(page: Page, teamId: string): Promise<void> {
  await page.goto(`/teams/${teamId}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible(SLOW);
}

/** Pages through the public gallery (through its "Next" links) until the demo card shows up. */
async function findInGallery(page: Page, title: string): Promise<Locator> {
  await page.goto("/demos");
  for (let pageNumber = 1; pageNumber <= 20; pageNumber++) {
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible(SLOW);
    const card = page.getByTestId("demo-card").filter({ hasText: title });
    if ((await card.count()) > 0) return card;
    const next = page.getByRole("navigation", { name: "Demo pages" }).locator('a[rel="next"]');
    if ((await next.count()) === 0) break;
    await next.click();
    await expect(page).toHaveURL(new RegExp(`page=${pageNumber + 1}`), SLOW);
  }
  throw new Error(`Demo "${title}" not found in the gallery`);
}

function teammateRow(page: Page, username: string): Locator {
  return page.getByRole("region", { name: "Who took part?" }).getByRole("listitem").filter({ hasText: username });
}

test("owner posts an idea, a team forms through join requests, starts, works and ships a public demo", async ({
  browser,
  db,
}) => {
  flow = undefined; // a repeat (--repeat-each) must never reuse an earlier run's team
  const owner = uniqueUsername("fo");
  const alice = uniqueUsername("fa");
  const bob = uniqueUsername("fb");
  const failer = uniqueUsername("ff");
  const tag = uniqueTag("flow");
  const title = `Full flow ${tag}`;
  const contexts: BrowserContext[] = [];

  try {
    // 1. The owner signs in from the header, completes the profile, posts an idea with two roles.
    const ownerContext = await browser.newContext();
    contexts.push(ownerContext);
    const ownerPage = await ownerContext.newPage();
    await signInFromHeader(ownerPage, owner);
    const postLink = mainNav(ownerPage).getByRole("link", { name: "Post an idea" });
    await postLink.click();
    await expect(ownerPage).toHaveURL(/\/ideas\/new$/, SLOW);
    await expect(postLink).toHaveAttribute("aria-current", "page");
    await expect(mainNav(ownerPage).getByRole("link", { name: "Ideas" })).not.toHaveAttribute("aria-current", "page");
    const ideaId = await postIdea(ownerPage, { title, stack: `TypeScript, ${tag}`, roles: ["Frontend", "Backend"] });
    await expect(ownerPage.getByText("No pending requests")).toBeVisible();
    await expect(roleRow(ownerPage, "Frontend")).toContainText("Open");
    await expect(roleRow(ownerPage, "Backend")).toContainText("Open");
    await expect(joinForm(ownerPage)).toHaveCount(0);

    // 2. Alice finds the idea through /ideas with the skill filter and requests Frontend.
    const a = await signedInContext(browser, alice, "PASSED", "/ideas");
    contexts.push(a.context);
    await expect(a.page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible(SLOW);
    await a.page.getByRole("textbox", { name: "Skill", exact: true }).fill(tag);
    await a.page.getByRole("button", { name: "Apply filters" }).click();
    await expect(a.page).toHaveURL(new RegExp(`skill=${tag}`), SLOW);
    await expect(a.page.getByTestId("ideas-count")).toHaveText("1 idea matches your filters");
    await a.page.getByRole("link", { name: title }).click();
    await expect(a.page.getByRole("heading", { level: 1, name: title })).toBeVisible(SLOW);
    await requestRole(a.page, "Frontend");
    await a.page.reload();
    await expect(a.page.getByRole("region", { name: "Your request" })).toContainText("Pending");
    await expect(joinForm(a.page)).toHaveCount(0);

    // 3. A user who FAILS the gate is refused. They opened the form while passing; their
    //    gate result then turns FAILED (a fresh sign-in as "fails"), and the submit is
    //    refused by the server. After a reload the page no longer offers the form.
    const f = await signedInContext(browser, failer, "PASSED", `/ideas/${ideaId}`);
    contexts.push(f.context);
    await expect(joinForm(f.page)).toBeVisible(SLOW);
    const flip = await browser.newContext();
    await signInAs(await flip.newPage(), failer, "FAILED", { timeout: SLOW.timeout });
    await flip.close();
    await joinForm(f.page).getByRole("radio", { name: "Backend" }).check();
    await joinForm(f.page).getByRole("button", { name: "Send request" }).click();
    await expect(joinForm(f.page).getByRole("alert")).toContainText(
      "Your GitHub account does not meet the experience requirements yet.",
      SLOW,
    );
    const failerRequests = await db.query(
      `SELECT 1 FROM "JoinRequest" r JOIN "User" u ON u.id = r."userId" WHERE u.username = $1`,
      [failer],
    );
    expect(failerRequests.rowCount).toBe(0);
    await f.page.reload();
    await expect(f.page.getByRole("region", { name: "GitHub experience required" })).toBeVisible(SLOW);
    await expect(joinForm(f.page)).toHaveCount(0);

    // 4. Bob finds it with the open-role filter and requests Backend.
    const b = await signedInContext(browser, bob, "PASSED", "/ideas");
    contexts.push(b.context);
    await b.page.getByRole("textbox", { name: "Skill", exact: true }).fill(tag);
    await b.page.getByRole("textbox", { name: "Open role", exact: true }).fill("back");
    await b.page.getByRole("button", { name: "Apply filters" }).click();
    await expect(b.page).toHaveURL(/role=back/, SLOW);
    await b.page.getByRole("link", { name: title }).click();
    await expect(b.page.getByRole("heading", { level: 1, name: title })).toBeVisible(SLOW);
    await requestRole(b.page, "Backend");

    // 5. The owner accepts both. The idea page shows the members, the roles filled, the team full.
    await ownerPage.reload();
    await pendingRequest(ownerPage, alice).getByRole("button", { name: /^Accept / }).click();
    await expect(pendingRequest(ownerPage, alice)).toHaveCount(0, SLOW);
    await expect(roleRow(ownerPage, "Frontend")).toContainText(alice);
    await pendingRequest(ownerPage, bob).getByRole("button", { name: /^Accept / }).click();
    await expect(pendingRequest(ownerPage, bob)).toHaveCount(0, SLOW);
    await expect(roleRow(ownerPage, "Backend")).toContainText(bob);
    await expect(ownerPage.getByText("3 of 4 members")).toBeVisible();
    await expect(ownerPage.getByText("No pending requests")).toBeVisible();

    await f.page.reload();
    await expect(f.page.getByRole("region", { name: "Not taking requests" })).toContainText("This team is full.", SLOW);
    await a.page.reload();
    await expect(roleRow(a.page, "Frontend")).toContainText("Filled");
    await expect(joinForm(a.page)).toHaveCount(0);

    // 6. Team page: both members listed; the owner cannot start without a goal, sets it, starts.
    await ownerPage.getByRole("link", { name: "View team page" }).click();
    await expect(ownerPage).toHaveURL(/\/teams\/[^/]+$/, SLOW);
    const teamId = new URL(ownerPage.url()).pathname.split("/").pop()!;
    const members = ownerPage.getByRole("region", { name: /Members/ });
    await expect(members).toContainText(alice);
    await expect(members).toContainText(bob);
    const start = ownerPage.getByRole("button", { name: "Start the team" });
    await expect(start).toBeDisabled();
    await expect(ownerPage.getByText("Set the goal first — a team cannot start without one.")).toBeVisible();
    await ownerPage.getByLabel("By Sunday, a user can …").fill(GOAL);
    await ownerPage.getByRole("button", { name: "Save goal" }).click();
    await expect(ownerPage.getByRole("strong").filter({ hasText: GOAL })).toBeVisible(SLOW);
    await expect(start).toBeEnabled();
    await start.click();
    await expect(ownerPage.getByText("Status: Building", { exact: true })).toBeVisible(SLOW);

    // 7. Alice adds a task and posts an update.
    await openTeam(a.page, teamId);
    await a.page.getByLabel("New task").fill("Wire up the join flow");
    await a.page.getByRole("button", { name: "Add task" }).click();
    await expect(a.page.getByRole("checkbox", { name: "Wire up the join flow" })).toBeVisible(SLOW);
    await a.page.getByLabel("Post an update").fill("Join flow works end to end.");
    await a.page.getByRole("button", { name: "Post update" }).click();
    await expect(
      a.page.getByRole("region", { name: "Progress updates" }).getByRole("listitem").filter({ hasText: "Join flow works end to end." }),
    ).toBeVisible(SLOW);

    // 8. Bob submits the demo.
    await openTeam(b.page, teamId);
    const demo = b.page.getByTestId("demo-section");
    await demo.getByLabel("Live demo URL").fill("https://full-flow.example.com");
    await demo.getByLabel("Repository URL").fill("https://github.com/example/full-flow");
    await demo.getByLabel("What did you build?").fill(DEMO_DESCRIPTION);
    await demo.getByRole("button", { name: "Submit demo" }).click();
    await expect(demo.getByRole("status").filter({ hasText: "Demo saved. It is live in the gallery." })).toBeVisible(SLOW);

    // 9. Signed out: the demo is in the gallery, on its detail page, and on Alice's profile.
    const visitor = await browser.newContext();
    contexts.push(visitor);
    const v = await visitor.newPage();
    const card = await findInGallery(v, title);
    await expect(card.getByRole("link", { name: /Live demo/ })).toHaveAttribute("href", "https://full-flow.example.com");
    await card.getByRole("link", { name: title, exact: true }).click();
    await expect(v).toHaveURL(/\/demos\/[^/]+$/, SLOW);
    await expect(v.getByRole("heading", { level: 1, name: title })).toBeVisible(SLOW);
    await expect(v.getByText(DEMO_DESCRIPTION)).toBeVisible();

    await v.goto(`/u/${alice}`);
    await expect(v.getByRole("heading", { level: 1, name: alice })).toBeVisible(SLOW);
    const shipped = v.getByRole("region", { name: "Shipped projects" }).getByRole("listitem").filter({ hasText: title });
    await expect(shipped).toContainText("Role: Frontend");
    await expect(v.getByRole("region", { name: "Reliability" })).toContainText("Not enough data yet");

    flow = { ideaId, teamId, title, owner, alice, bob };
  } finally {
    await closeAll(contexts);
  }
});

test("after the weekend, teammates confirm each other and the reliability card shows the score", async ({
  browser,
  db,
}) => {
  test.skip(!flow, "needs the team from the previous test");
  const { ideaId, teamId, owner, alice, bob } = flow!;
  const contexts: BrowserContext[] = [];

  try {
    // THE ONLY DATABASE WRITE in this file: move the weekend into the past so confirming
    // opens (a test cannot wait for a real weekend to end). See the comment at the top.
    const moved = await db.query(`UPDATE "Idea" SET "weekendDate" = $1 WHERE id = $2`, [PAST_SATURDAY, ideaId]);
    expect(moved.rowCount).toBe(1);

    // Owner and Bob both confirm that Alice took part. Nobody gets a control for themself.
    for (const [confirmer, other] of [
      [owner, bob],
      [bob, owner],
    ] as const) {
      const { context, page } = await signedInContext(browser, confirmer, "PASSED", `/teams/${teamId}`);
      contexts.push(context);
      await openTeam(page, teamId);
      const section = page.getByRole("region", { name: "Who took part?" });
      await expect(section).toBeVisible(SLOW);
      await expect(teammateRow(page, confirmer)).toHaveCount(0);
      await expect(teammateRow(page, other)).toBeVisible();
      await teammateRow(page, alice).getByRole("button", { name: new RegExp(`^Took part\\s*: ${alice}$`) }).click();
      await expect(teammateRow(page, alice).getByText("You answered: took part")).toBeVisible(SLOW);
      await expect(teammateRow(page, alice).getByRole("button")).toHaveCount(0);
    }

    // Signed out: Alice's public profile shows a score from two teammates on one team.
    const visitor = await browser.newContext();
    contexts.push(visitor);
    const v = await visitor.newPage();
    await v.goto(`/u/${alice}`);
    await expect(v.getByRole("heading", { level: 1, name: alice })).toBeVisible(SLOW);
    const reliability = v.getByRole("region", { name: "Reliability" });
    await expect(reliability.getByText("75%")).toBeVisible();
    await expect(reliability.getByRole("definition").first()).toHaveText("1");
    await expect(reliability).not.toContainText("Not enough data yet");
  } finally {
    await closeAll(contexts);
  }
});
