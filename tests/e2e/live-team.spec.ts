import "dotenv/config";
import type { Page } from "@playwright/test";
import { expect, test, type Pool } from "./db";
import { SLOW, expectNoAxeViolations, expectNoHorizontalScroll } from "./helpers";
import { signedInContext, uniqueTag } from "./join-helpers";
import { PAST_SATURDAY, seedTeam, seedUser, upcomingSaturday, type SeededUser } from "./seed";

// F-17: live team updates. Two people with the same team page open; one writes, the
// other sees it within a few seconds without reloading. Generous timeouts, no sleeps.
test.describe.configure({ timeout: 240_000 });

const LIVE_REFRESH = { timeout: 15_000 } as const;
const NARROWEST = { width: 320, height: 800 };

test.beforeAll(async ({ request }) => {
  test.setTimeout(240_000);
  await request.get("/teams/warmup-unknown-id", { timeout: 120_000 });
  // Compiles the stream route (an unknown team answers 404 right away).
  await request.get("/api/teams/warmup-unknown-id/live", { timeout: 120_000 });
});

async function startedTeam(db: Pool): Promise<{ owner: SeededUser; mate: SeededUser; teamId: string; chat: string }> {
  const owner = await seedUser(db, { prefix: "lvo" });
  const mate = await seedUser(db, { prefix: "lvm" });
  const { teamId } = await seedTeam(db, { members: [owner, mate], status: "STARTED", weekendDate: upcomingSaturday() });
  const chat = `https://discord.gg/${uniqueTag("room")}`;
  await db.query(`UPDATE "Team" SET "chatUrl" = $1 WHERE id = $2`, [chat, teamId]);
  return { owner, mate, teamId, chat };
}

function indicator(page: Page) {
  return page.getByTestId("live-indicator");
}

async function openLive(page: Page, teamId: string): Promise<void> {
  await page.goto(`/teams/${teamId}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible(SLOW);
  await expect(indicator(page)).toHaveText("Live updates: Live", SLOW);
  // Survives client-side refreshes, disappears on a full reload.
  await page.evaluate(() => document.documentElement.setAttribute("data-no-reload", "yes"));
}

async function postUpdate(page: Page, text: string): Promise<void> {
  await page.getByLabel("Post an update").fill(text);
  await page.getByRole("button", { name: "Post update" }).click();
  await expect(page.getByRole("region", { name: "Progress updates" }).getByText(text)).toBeVisible(SLOW);
}

async function addTask(page: Page, title: string): Promise<void> {
  await page.getByLabel("New task").fill(title);
  await page.getByRole("button", { name: "Add task" }).click();
  await expect(page.getByRole("checkbox", { name: title })).toBeVisible(SLOW);
}

test("a teammate's update and task appear without reloading; typed text and focus survive", async ({ browser, db }) => {
  const { owner, mate, teamId } = await startedTeam(db);
  const writer = await signedInContext(browser, owner.username, "PASSED", `/teams/${teamId}`);
  const reader = await signedInContext(browser, mate.username, "PASSED", `/teams/${teamId}`);
  try {
    await openLive(writer.page, teamId);
    await openLive(reader.page, teamId);
    const draft = reader.page.getByLabel("Post an update");
    await draft.fill("Half-written note, not sent yet");
    await expect(draft).toBeFocused();

    const update = uniqueTag("Login works");
    const task = uniqueTag("Deploy preview");
    await postUpdate(writer.page, update);
    await addTask(writer.page, task);

    await expect(reader.page.getByRole("region", { name: "Progress updates" }).getByText(update)).toBeVisible(LIVE_REFRESH);
    await expect(reader.page.getByRole("checkbox", { name: task })).toBeVisible(LIVE_REFRESH);
    await expect(reader.page.getByRole("status").filter({ hasText: "Updated just now" })).toBeVisible();
    await expect(draft).toHaveValue("Half-written note, not sent yet");
    await expect(draft).toBeFocused();
    await expect(reader.page.locator("html")).toHaveAttribute("data-no-reload", "yes");
  } finally {
    await writer.context.close();
    await reader.context.close();
  }
});

test("a signed-out visitor gets the refresh but never the chat link; axe and 320px are clean", async ({ page, browser, db }) => {
  const { owner, teamId, chat } = await startedTeam(db);
  await openLive(page, teamId);
  const writer = await signedInContext(browser, owner.username, "PASSED", `/teams/${teamId}`);
  try {
    await openLive(writer.page, teamId);
    const update = uniqueTag("Visitor can see this");
    await postUpdate(writer.page, update);

    await expect(page.getByRole("region", { name: "Progress updates" }).getByText(update)).toBeVisible(LIVE_REFRESH);
    await expect(page.locator("html")).toHaveAttribute("data-no-reload", "yes");
    expect(await page.content()).not.toContain(chat);

    await expectNoAxeViolations(page);
    await expectNoHorizontalScroll(page);
    await page.setViewportSize(NARROWEST);
    await expect(indicator(page)).toBeVisible();
    await expectNoHorizontalScroll(page);
    await expectNoAxeViolations(page, `${page.url()} at 320px`);
  } finally {
    await writer.context.close();
  }
});

test("the stream answers text/event-stream with a version only, and 404 for an unknown team", async ({ page, request, db }) => {
  const { chat, teamId } = await startedTeam(db);
  const missing = await request.get("/api/teams/no-such-team/live", { timeout: 60_000 });
  expect(missing.status()).toBe(404);

  // The stream stays open for minutes: read its first bytes in the browser, then abort.
  await page.goto(`/teams/${teamId}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible(SLOW);
  const first = await page.evaluate(async (path) => {
    const controller = new AbortController();
    const response = await fetch(path, { signal: controller.signal });
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let text = "";
    for (let i = 0; i < 5 && !text.includes("data: "); i++) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
    controller.abort();
    return { status: response.status, type: response.headers.get("content-type"), text };
  }, `/api/teams/${teamId}/live`);

  expect(first.status).toBe(200);
  expect(first.type).toBe("text/event-stream; charset=utf-8");
  expect(first.text).toMatch(/event: version\ndata: [0-9a-f]{32}\n\n/);
  expect(first.text).not.toContain(chat);
});

test("once the weekend is over the page opens no stream and shows no indicator", async ({ page, db }) => {
  const owner = await seedUser(db, { prefix: "lvp" });
  const { teamId } = await seedTeam(db, { members: [owner], status: "STARTED", weekendDate: PAST_SATURDAY });
  const streams: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/live")) streams.push(request.url());
  });
  await page.goto(`/teams/${teamId}`);
  await expect(page.getByTestId("weekend-over-note")).toBeVisible(SLOW);
  await expect(indicator(page)).toHaveCount(0);
  expect(streams).toEqual([]);
});
