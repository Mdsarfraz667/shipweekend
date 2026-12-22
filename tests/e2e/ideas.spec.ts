import AxeBuilder from "@axe-core/playwright";
import { expect as baseExpect, test, type Browser, type Page } from "@playwright/test";
import { signInAs, uniqueUsername } from "./helpers";

// Each ideas route is compiled on its first visit under `next dev`; under load that can exceed 10s.
const expect = baseExpect.configure({ timeout: 30_000 });

type PostOptions = { title?: string; skill?: string; role?: string };

/** A token safe as a stack tag and unique to this test. */
function uniqueTag(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** Fills and submits /ideas/new (the page must already be open). Returns the new idea's URL. */
async function postIdea(page: Page, options: PostOptions = {}): Promise<string> {
  const title = options.title ?? `Weekend idea ${uniqueTag("")}`;
  await page.getByRole("textbox", { name: "Title", exact: true }).fill(title);
  await page.getByRole("textbox", { name: "Problem", exact: true }).fill("Small teams lose track of who is building what over a weekend.");
  await page.getByRole("textbox", { name: "Stack", exact: true }).fill(`TypeScript, ${options.skill ?? "postgres"}`);
  await page.getByRole("combobox", { name: "Weekend", exact: true }).selectOption({ index: 1 });
  await page.getByRole("textbox", { name: "Role 1", exact: true }).fill(options.role ?? "Frontend");
  await page.getByRole("button", { name: "Post idea" }).click();
  await expect(page).toHaveURL(/\/ideas\/(?!new$)[^/]+$/);
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  return page.url();
}

async function signedInPage(browser: Browser, gate: "PASSED" | "FAILED" = "PASSED", username = uniqueUsername()) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signInAs(page, username, gate, { callbackUrl: "/ideas/new" });
  return { context, page, username };
}

async function expectNoSeriousAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  const blocking = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(blocking.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test("a passing user posts an idea and sees it on the detail page", async ({ page }) => {
  await signInAs(page, uniqueUsername(), "PASSED", { callbackUrl: "/ideas/new" });
  await expect(page).toHaveURL(/\/ideas\/new$/);

  await postIdea(page, { title: "Shared grocery list", role: "Backend" });

  await expect(page.getByText("Small teams lose track")).toBeVisible();
  await expect(page.getByRole("list", { name: "Stack" })).toContainText("typescript");
  await expect(page.getByText("1 of 4 members")).toBeVisible();
  await expect(page.getByRole("link", { name: "View team page" })).toHaveAttribute("href", /\/teams\//);
  await expect(page.getByRole("listitem").filter({ hasText: "Backend" })).toContainText("Open");
  await expect(page.getByRole("link", { name: "Edit" })).toBeVisible();

  // The team page (feature 7) exists now: the link resolves to this idea's team.
  await page.getByRole("link", { name: "View team page" }).click();
  await expect(page).toHaveURL(/\/teams\/[^/]+$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Shared grocery list");
});

test("invalid input shows errors on the fields and keeps the values", async ({ page }) => {
  await signInAs(page, uniqueUsername(), "PASSED", { callbackUrl: "/ideas/new" });
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("Shrt");
  await page.getByRole("button", { name: "Post idea" }).click();

  await expect(page.locator("#idea-form-message")).toContainText("Please fix the highlighted fields.");
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue("Shrt");
  await expect(page.getByRole("combobox", { name: "Weekend", exact: true })).toHaveAttribute("aria-invalid", "true");
});

test("a user who fails the gate sees an explanation, and a direct submit is refused", async ({ page, browser }) => {
  const failing = uniqueUsername("fail");
  await signInAs(page, failing, "FAILED", { callbackUrl: "/ideas/new" });
  await expect(page.getByRole("heading", { name: "Posting needs a more experienced GitHub account" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to profile settings" })).toHaveAttribute("href", "/settings/profile#github-check");
  await expect(page.getByRole("button", { name: "Post idea" })).toHaveCount(0);

  // The form was loaded while the user passed; the gate result changes before submit.
  const { context, page: formPage, username } = await signedInPage(browser, "PASSED");
  await formPage.getByRole("textbox", { name: "Title", exact: true }).fill("Sneaky late submit");
  const other = await browser.newContext();
  await signInAs(await other.newPage(), username, "FAILED");
  await other.close();

  await formPage.getByRole("textbox", { name: "Problem", exact: true }).fill("This should never be saved because the gate now fails.");
  const sneakyTag = uniqueTag("sneaky");
  await formPage.getByRole("textbox", { name: "Stack", exact: true }).fill(sneakyTag);
  await formPage.getByRole("combobox", { name: "Weekend", exact: true }).selectOption({ index: 1 });
  await formPage.getByRole("textbox", { name: "Role 1", exact: true }).fill("Backend");
  await formPage.getByRole("button", { name: "Post idea" }).click();

  await expect(formPage.locator("#idea-form-message")).toContainText("does not meet the experience requirements");
  await expect(formPage).toHaveURL(/\/ideas\/new$/);
  // The server refused the write: no idea with this unique tag exists.
  await formPage.goto(`/ideas?skill=${sneakyTag}`);
  await expect(formPage.getByText("No ideas match these filters")).toBeVisible();
  await context.close();
});

test("when GitHub cannot be checked, /ideas/new offers a retry instead of a failure", async ({ page }) => {
  // Mock GitHub client errors for usernames starting with gh-error; UNCHECKED forces a check.
  await signInAs(page, uniqueUsername("gh-error"), "UNCHECKED", { callbackUrl: "/ideas/new" });
  await expect(page.getByRole("heading", { name: "We could not check your GitHub account right now" })).toBeVisible();
  await expect(page.getByText("This is not a pass or a fail")).toBeVisible();
  await expect(page.getByRole("link", { name: "Try again" })).toHaveAttribute("href", "/ideas/new");
  await expect(page.getByRole("heading", { name: "Posting needs a more experienced GitHub account" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Go to profile settings" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Post idea" })).toHaveCount(0);
  await expectNoSeriousAxeViolations(page);
});

test("the owner edits and then closes the idea", async ({ page }) => {
  const skill = uniqueTag("edit");
  await signInAs(page, uniqueUsername(), "PASSED", { callbackUrl: "/ideas/new" });
  const url = await postIdea(page, { title: "Before the edit", skill });

  await page.getByRole("link", { name: "Edit" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Edit idea" })).toBeVisible();
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("After the edit");
  await page.getByRole("textbox", { name: "Role 1", exact: true }).fill("Web UI");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page).toHaveURL(url);
  await expect(page.getByRole("heading", { level: 1, name: "After the edit" })).toBeVisible();
  await expect(page.getByText("Web UI")).toBeVisible();

  await page.getByRole("button", { name: "Close idea" }).click();
  await expect(page.getByText("Closed", { exact: true })).toBeVisible();
  await expect(page.getByText("can no longer be edited")).toBeVisible();

  await page.goto(`/ideas?skill=${skill}`);
  await expect(page.getByRole("heading", { name: "No ideas match these filters" })).toBeVisible();
});

test("a non-owner cannot open the edit page", async ({ page, browser }) => {
  const { context, page: ownerPage } = await signedInPage(browser);
  const url = await postIdea(ownerPage);
  await context.close();

  await signInAs(page, uniqueUsername("other"), "PASSED", { callbackUrl: new URL(url).pathname });
  await expect(page.getByRole("link", { name: "Edit" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Close idea" })).toHaveCount(0);

  await page.goto(`${new URL(url).pathname}/edit`);
  await expect(page.getByRole("heading", { name: "We could not find that idea" })).toBeVisible();
});

test("a signed-out visitor filters by skill and by role, shares the URL and opens an idea", async ({ page, browser }) => {
  const skill = uniqueTag("sk");
  const role = `Role ${uniqueTag("r")}`;
  const title = `Filterable ${uniqueTag("")}`;
  const { context, page: ownerPage } = await signedInPage(browser);
  await postIdea(ownerPage, { title, skill, role });
  await context.close();

  await page.goto("/ideas");
  await page.getByRole("textbox", { name: "Skill", exact: true }).fill(skill.toUpperCase());
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page).toHaveURL(new RegExp(`skill=${skill.toUpperCase()}`));
  await expect(page.getByTestId("ideas-count")).toHaveText("1 idea matches your filters");
  await expect(page.getByRole("link", { name: title })).toBeVisible();

  await page.getByRole("link", { name: "Clear filters" }).first().click();
  await expect(page).toHaveURL(/\/ideas$/);
  await page.getByRole("textbox", { name: "Open role", exact: true }).fill(role.slice(5).toLowerCase());
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page).toHaveURL(/role=r/);
  await expect(page.getByTestId("ideas-count")).toHaveText("1 idea matches your filters");

  // The filtered URL is shareable: a fresh visit shows the same result.
  await page.goto(page.url());
  await page.getByRole("link", { name: title }).click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
});

test("an unmatched filter shows the filtered empty state; bad query values do not crash", async ({ page }) => {
  await page.goto(`/ideas?skill=${uniqueTag("none")}`);
  await expect(page.getByRole("heading", { name: "No ideas match these filters" })).toBeVisible();

  const response = await page.goto(`/ideas?page=abc&from=2026-02-30&to=nope&role=${"x".repeat(500)}`);
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();
});

test("ideas pages have no serious axe violations and no horizontal scroll at phone width", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signInAs(page, uniqueUsername("a11y"), "PASSED", { callbackUrl: "/ideas/new" });

  await expectNoSeriousAxeViolations(page);
  await expectNoHorizontalScroll(page);

  const url = await postIdea(page);
  await expectNoSeriousAxeViolations(page);
  await expectNoHorizontalScroll(page);

  for (const path of ["/ideas", `${new URL(url).pathname}/edit`]) {
    await page.goto(path);
    await expectNoSeriousAxeViolations(page);
    await expectNoHorizontalScroll(page);
  }
});

test("an unknown idea id shows a not-found heading that matches the title, with a way back to browse", async ({ page }) => {
  await page.goto("/ideas/does-not-exist");
  await expect(page.getByRole("heading", { level: 1, name: "We could not find that idea" })).toBeVisible();
  await expect(page).toHaveTitle(/Idea not found/);
  await expect(page.getByRole("main").getByRole("link", { name: "Browse ideas" })).toHaveAttribute("href", "/ideas");
});

test("on a phone, a failing user follows the gate notice straight to their GitHub numbers", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAs(page, uniqueUsername("failph"), "FAILED", { callbackUrl: "/ideas/new" });
  await page.getByRole("link", { name: "Go to profile settings" }).click();
  await expect(page).toHaveURL(/\/settings\/profile#github-check$/);
  const table = page.getByRole("table", { name: "Your GitHub numbers compared with the requirements" });
  await expect(table).toBeInViewport();
  // The panel sits above the profile form for users who have not passed.
  const panelBox = await page.locator("#github-check").boundingBox();
  const formBox = await page.getByRole("heading", { name: "Your developer profile" }).boundingBox();
  expect(panelBox?.y ?? Infinity).toBeLessThan(formBox?.y ?? 0);
});
