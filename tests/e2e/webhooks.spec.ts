import "dotenv/config";
import { createHmac, randomUUID } from "node:crypto";
import type { APIRequestContext, Page } from "@playwright/test";
import { expect, test, type Pool } from "./db";
import { SLOW, expectNoAxeViolations, expectNoHorizontalScroll, signInAs } from "./helpers";
import { uniqueTag } from "./join-helpers";
import { seedTeam, seedUser, upcomingSaturday, type SeededUser } from "./seed";
import { deriveTeamWebhookSecret } from "../../src/lib/webhook-secret";
import { E2E_WEBHOOK_SECRET } from "./webhook-secret";

// F-16: GitHub webhook → "Repo activity" on /teams/[id]. Deliveries are mocked payloads,
// signed with the team's secret, derived from the fake app secret of the Playwright dev server (D-034).
test.describe.configure({ timeout: 180_000 });

const NARROWEST = { width: 320, height: 800 };
const OLD_WEBHOOK = "/api/webhooks/github";
const webhookOf = (teamId: string) => `${OLD_WEBHOOK}/${teamId}`;
const secretOf = (teamId: string) => deriveTeamWebhookSecret(E2E_WEBHOOK_SECRET, teamId);

test.beforeAll(async ({ request }) => {
  test.setTimeout(240_000);
  await request.get("/teams/warmup-unknown-id", { timeout: 120_000 });
  // Compiles the route handler (GET answers 405).
  await request.get(webhookOf("warmup"), { timeout: 120_000 });
});

function sign(body: string, secret: string): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

async function postDelivery(request: APIRequestContext, url: string, event: string, body: string, signature: string) {
  return request.post(url, {
    data: body,
    headers: {
      "content-type": "application/json",
      "x-github-event": event,
      "x-github-delivery": randomUUID(),
      "x-hub-signature-256": signature,
    },
    timeout: 60_000,
  });
}

/** A STARTED team owned by a fresh user, with a unique GitHub repository link (or none). */
async function startedTeam(db: Pool, withRepo = true): Promise<{ owner: SeededUser; teamId: string; repoUrl: string }> {
  const owner = await seedUser(db, { prefix: "own", gate: { status: "PASSED", mergedPrs: 42, contributions: 900 } });
  const { teamId } = await seedTeam(db, { members: [owner], status: "STARTED", weekendDate: upcomingSaturday() });
  const repoUrl = `https://github.com/e2e-org/${uniqueTag("repo").toLowerCase()}`;
  if (withRepo) await db.query(`UPDATE "Team" SET "repoUrl" = $2 WHERE id = $1`, [teamId, repoUrl]);
  return { owner, teamId, repoUrl };
}

function activity(page: Page) {
  return page.getByRole("region", { name: "Repo activity" });
}

function connectBlock(page: Page) {
  return page.getByTestId("connect-repo-activity");
}

async function openTeam(page: Page, teamId: string): Promise<void> {
  await page.goto(`/teams/${teamId}`);
  await expect(activity(page).getByRole("heading", { level: 2, name: "Repo activity" })).toBeVisible(SLOW);
}

async function audit(page: Page): Promise<void> {
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolations(page);
  const original = page.viewportSize();
  await page.setViewportSize(NARROWEST);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolations(page, `${page.url()} at 320px`);
  if (original) await page.setViewportSize(original);
}

test("signed-out visitor: empty state, no connect block", async ({ page, db }) => {
  const { teamId } = await startedTeam(db);

  await openTeam(page, teamId);

  await expect(activity(page).getByRole("heading", { name: "No repo activity yet" })).toBeVisible();
  await expect(activity(page)).not.toContainText("Connect the repository below");
  await expect(connectBlock(page)).toHaveCount(0);
  await audit(page);
});

test("a signed mocked push appears on the team page; a wrong signature gets 401 and shows nothing", async ({ page, db, request }) => {
  const { teamId, repoUrl } = await startedTeam(db);
  const message = uniqueTag("Add clock screen");
  const body = (msg: string) =>
    JSON.stringify({
      ref: "refs/heads/main",
      compare: `${repoUrl}/compare/abc123...def456`,
      commits: [{ message: msg }, { message: "Second" }, { message: "Third" }],
      head_commit: { message: "Third" },
      // Upper case and `.git`: matched after normalisation.
      repository: { html_url: `${repoUrl.replace("github.com", "GitHub.com")}.git` },
      sender: { login: "ana-dev" },
    });

  const forged = body(`forged ${message}`);
  const rejected = await postDelivery(request, webhookOf(teamId), "push", forged, sign(forged, "wrong-secret-not-real-0000000"));
  expect(rejected.status()).toBe(401);
  // The app secret is not a signature key, and the address without a team id is gone (D-034).
  expect((await postDelivery(request, webhookOf(teamId), "push", forged, sign(forged, E2E_WEBHOOK_SECRET))).status()).toBe(401);
  expect((await postDelivery(request, OLD_WEBHOOK, "push", forged, sign(forged, E2E_WEBHOOK_SECRET))).status()).toBe(404);
  await openTeam(page, teamId);
  await expect(activity(page).getByRole("heading", { name: "No repo activity yet" })).toBeVisible();

  const accepted = await postDelivery(request, webhookOf(teamId), "push", body(message), sign(body(message), secretOf(teamId)));
  expect(accepted.status()).toBe(201);

  await openTeam(page, teamId);
  const line = activity(page).getByRole("listitem").filter({ hasText: message });
  await expect(line).toHaveCount(1);
  await expect(line).toContainText(`ana-dev pushed 3 commits to main: “${message}”`);
  await expect(line.locator("time")).toHaveText(/UTC$/);
  await expect(line.getByRole("link", { name: /Compare on GitHub/ })).toHaveAttribute("href", `${repoUrl}/compare/abc123...def456`);
  await expect(activity(page)).not.toContainText("forged");
  const { rows } = await db.query<{ n: string }>(`SELECT count(*) AS n FROM "RepoEvent" WHERE "teamId" = $1`, [teamId]);
  expect(Number(rows[0].n)).toBe(1);
  await audit(page);
});

test("owner sees the connect block and gets the secret only by asking; a non-member sees neither", async ({ browser, db }) => {
  const { owner, teamId } = await startedTeam(db);
  const outsider = await seedUser(db, { prefix: "out", gate: { status: "PASSED", mergedPrs: 42, contributions: 900 } });

  const ownerContext = await browser.newContext();
  const ownerPage = await ownerContext.newPage();
  await signInAs(ownerPage, owner.username, "PASSED", { callbackUrl: `/teams/${teamId}`, timeout: SLOW.timeout });
  await openTeam(ownerPage, teamId);
  await expect(activity(ownerPage)).toContainText("Connect the repository below");
  const block = connectBlock(ownerPage);
  await expect(block.getByRole("heading", { level: 3, name: "Connect repo activity" })).toBeVisible();
  await expect(ownerPage.getByTestId("webhook-payload-url")).toHaveText(new RegExp(`^http://localhost:\\d+/api/webhooks/github/${teamId}$`));
  await expect(block).toContainText("application/json");
  await expect(block).toContainText("Pushes and Pull requests");
  expect(await ownerPage.content()).not.toContain(E2E_WEBHOOK_SECRET);
  expect(await ownerPage.content()).not.toContain(secretOf(teamId));
  await audit(ownerPage);

  // By keyboard: the button is replaced by the field, which gets the focus.
  await block.getByRole("button", { name: "Show webhook secret" }).focus();
  const answer = ownerPage.waitForResponse((response) => response.request().method() === "POST" && response.url().includes(teamId));
  await ownerPage.keyboard.press("Enter");
  expect((await answer).headers()["cache-control"]).toContain("no-store");
  const secretField = block.getByRole("textbox", { name: "Webhook secret" });
  await expect(secretField).toHaveValue(secretOf(teamId), SLOW);
  await expect(secretField).toBeFocused();
  expect(await ownerPage.content()).not.toContain(E2E_WEBHOOK_SECRET);
  await audit(ownerPage);
  // Leaving the page forgets it.
  await openTeam(ownerPage, teamId);
  expect(await ownerPage.content()).not.toContain(secretOf(teamId));
  await ownerContext.close();

  const outsiderContext = await browser.newContext();
  const outsiderPage = await outsiderContext.newPage();
  await signInAs(outsiderPage, outsider.username, "PASSED", { callbackUrl: `/teams/${teamId}`, timeout: SLOW.timeout });
  await openTeam(outsiderPage, teamId);
  await expect(connectBlock(outsiderPage)).toHaveCount(0);
  await expect(activity(outsiderPage)).not.toContainText("Connect the repository below");
  expect(await outsiderPage.content()).not.toContain(secretOf(teamId));
  await outsiderContext.close();
});

test("owner without a repository link is asked to save it first", async ({ page, db }) => {
  const { owner, teamId } = await startedTeam(db, false);

  await signInAs(page, owner.username, "PASSED", { callbackUrl: `/teams/${teamId}`, timeout: SLOW.timeout });
  await openTeam(page, teamId);

  await expect(connectBlock(page)).toContainText("Save the repository link first.");
  await expect(page.getByTestId("webhook-payload-url")).toHaveCount(0);
});
