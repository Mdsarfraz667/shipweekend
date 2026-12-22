import { expect, type Browser, type BrowserContext, type Locator, type Page, type Request } from "@playwright/test";
import { SLOW, signInAs, type TestGate } from "./helpers";

/** A token safe as a stack tag (lower-case letters and digits) and unique to this test. */
export function uniqueTag(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** A fresh browser context (own cookies) signed in as `username`, landing on `callbackUrl`. */
export async function signedInContext(
  browser: Browser,
  username: string,
  gate: TestGate,
  callbackUrl: string,
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signInAs(page, username, gate, { callbackUrl, timeout: SLOW.timeout });
  return { context, page };
}

export type IdeaToPost = { title: string; stack: string; roles: readonly string[] };

/**
 * Fills and submits /ideas/new (the page must be open). Waits for hydration (the
 * "Add a role" button only exists once React runs) before adding role rows.
 * Picks the first upcoming Saturday. Returns the idea id.
 */
export async function postIdea(page: Page, idea: IdeaToPost): Promise<string> {
  await expect(page.getByRole("heading", { level: 1, name: "Post an idea" })).toBeVisible(SLOW);
  const addRole = page.getByRole("button", { name: "Add a role" });
  await expect(addRole).toBeVisible(SLOW);
  await page.getByRole("textbox", { name: "Title", exact: true }).fill(idea.title);
  await page
    .getByRole("textbox", { name: "Problem", exact: true })
    .fill("Small teams lose track of who is building what over a weekend, so nothing ships.");
  await page.getByRole("textbox", { name: "Stack", exact: true }).fill(idea.stack);
  await page.getByRole("combobox", { name: "Weekend", exact: true }).selectOption({ index: 1 });
  for (const [index, role] of idea.roles.entries()) {
    if (index > 0) await addRole.click();
    await page.getByRole("textbox", { name: `Role ${index + 1}`, exact: true }).fill(role);
  }
  await page.getByRole("button", { name: "Post idea" }).click();
  await expect(page).toHaveURL(/\/ideas\/(?!new$)[^/?#]+$/, SLOW);
  await expect(page.getByRole("heading", { level: 1, name: idea.title })).toBeVisible(SLOW);
  return new URL(page.url()).pathname.split("/").pop()!;
}

export function rolesRegion(page: Page): Locator {
  return page.getByRole("region", { name: "Roles" });
}

export function roleRow(page: Page, role: string): Locator {
  return rolesRegion(page).getByRole("listitem").filter({ hasText: role });
}

export function joinForm(page: Page): Locator {
  return page.getByRole("form", { name: "Request to join" });
}

export function ownerRequests(page: Page): Locator {
  return page.getByRole("region", { name: /Join requests/ });
}

export function pendingRequest(page: Page, username: string): Locator {
  return ownerRequests(page).getByRole("listitem").filter({ hasText: `@${username}` });
}

/**
 * Chooses a role in the join form, adds a message and sends it. On success the action
 * revalidates the idea page, so the form is replaced by the "Your request" status.
 */
export async function requestRole(page: Page, role: string, message = "I can take this on all weekend."): Promise<void> {
  const form = joinForm(page);
  await form.getByRole("radio", { name: role }).check();
  await form.getByLabel("Message (optional)").fill(message);
  await form.getByRole("button", { name: "Send request" }).click();
  const own = page.getByRole("region", { name: "Your request" });
  await expect(own).toContainText("Pending", SLOW);
  await expect(own).toContainText(role);
}

/** A server action request as the browser sent it: enough to replay it from another session. */
export type CapturedAction = { url: string; headers: Record<string, string>; body: Buffer };

function isServerAction(request: Request): boolean {
  return request.method() === "POST" && request.headers()["next-action"] !== undefined;
}

function toCaptured(request: Request): CapturedAction {
  const { cookie: _cookie, "content-length": _length, ...headers } = request.headers();
  void _cookie;
  void _length;
  return { url: request.url(), headers, body: request.postDataBuffer() ?? Buffer.alloc(0) };
}

/** Runs `trigger` and returns the server action request it caused (the request still goes through). */
export async function captureServerAction(page: Page, trigger: () => Promise<void>): Promise<CapturedAction> {
  const [request] = await Promise.all([page.waitForRequest(isServerAction, SLOW), trigger()]);
  return toCaptured(request);
}

/**
 * Runs `trigger` but aborts the server action request before it reaches the server,
 * so nothing is written; returns it for replaying from another session.
 */
export async function captureServerActionWithoutSending(page: Page, trigger: () => Promise<void>): Promise<CapturedAction> {
  let captured: CapturedAction | undefined;
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (!captured && isServerAction(request)) {
      captured = toCaptured(request);
      await route.abort();
      return;
    }
    await route.fallback();
  });
  try {
    await trigger();
    await expect.poll(() => captured !== undefined, SLOW).toBe(true);
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
  return captured!;
}

/**
 * Sends a captured server action as the user signed in to `context` (its cookies),
 * like a hand-made request would. Returns the response body (the RSC payload, which
 * carries the action's returned state).
 */
export async function replayServerAction(context: BrowserContext, action: CapturedAction): Promise<string> {
  const response = await context.request.post(action.url, { headers: action.headers, data: action.body, ...SLOW });
  expect(response.status(), "server action HTTP status").toBe(200);
  return response.text();
}
