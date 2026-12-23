import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

export type TestGate = "PASSED" | "FAILED" | "UNCHECKED";

const GATE_LABELS: Record<TestGate, string> = {
  PASSED: "Passes the GitHub gate",
  FAILED: "Fails the gate",
  UNCHECKED: "Unchecked",
};

/** A username unique to this test run and worker (GitHub-login charset, ≤ 39 chars). */
export function uniqueUsername(prefix = "e2e"): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Signs in with the test sign-in form. If `page` is not on /signin, opens it
 * (with `callbackUrl`, default "/"). Waits until the header shows the user.
 */
export async function signInAs(
  page: Page,
  username: string,
  gate: TestGate = "PASSED",
  options: { callbackUrl?: string; timeout?: number } = {},
): Promise<void> {
  if (!new URL(page.url(), "http://x").pathname.startsWith("/signin")) {
    const callbackUrl = options.callbackUrl ?? "/";
    await page.goto(`/signin?callbackUrl=${encodeURIComponent(callbackUrl)}`);
  }
  await page.getByLabel("Username").fill(username);
  await page.getByLabel(GATE_LABELS[gate]).check();
  await page.getByRole("button", { name: "Sign in for testing" }).click();
  await expect(page.getByTestId("current-user")).toContainText(username, { timeout: options.timeout ?? 30_000 });
}

export async function signOut(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
}

const TITLE_TIMEOUT = 15_000;
const WCAG_21_AA = ["wcag2a", "wcag2aa", "wcag21aa"];
const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/**
 * Every axe scan goes through here. Next.js streams <title> separately from the page and
 * replaces it on every navigation and refresh, so the document can be untitled for a moment
 * (docs/TESTING.md). Waits for a title first; a page that never gets one fails here.
 */
async function scanWithAxe(page: Page, tags: string[], include?: string) {
  await expect(page, `${page.url()} never got a document title`).not.toHaveTitle("", { timeout: TITLE_TIMEOUT });
  const builder = new AxeBuilder({ page }).withTags(tags);
  return (include ? builder.include(include) : builder).analyze();
}

/**
 * Fails on any serious or critical axe violation (WCAG 2.0/2.1 A and AA rules).
 * `include` limits the scan to one CSS selector.
 */
export async function expectNoSeriousAxeViolations(page: Page, include?: string): Promise<void> {
  const results = await scanWithAxe(page, WCAG_21_AA, include);
  const blocking = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(blocking.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

/** Fails on an axe violation of ANY impact (WCAG 2.0/2.1 A and AA rules, plus 2.2 AA such as target-size). */
export async function expectNoAxeViolations(page: Page, where = page.url()): Promise<void> {
  const results = await scanWithAxe(page, WCAG_22_AA);
  const found = results.violations.map(
    (v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
  );
  expect(found, `axe violations on ${where}`).toEqual([]);
}

/**
 * Page structure: `lang`, a title matching `title`, the landmarks (header, labelled
 * main navigation, main, footer), exactly one h1, and no skipped heading level.
 */
export async function expectPageStructure(page: Page, title: RegExp): Promise<void> {
  await expect(page).toHaveTitle(title);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByRole("banner")).toHaveCount(1);
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(1);
  await expect(page.getByRole("main")).toHaveCount(1);
  await expect(page.getByRole("contentinfo")).toHaveCount(1);
  const levels = await page
    .locator("h1, h2, h3, h4, h5, h6")
    .evaluateAll((nodes) =>
      nodes
        .filter((node) => (node as HTMLElement).offsetParent !== null || node.classList.contains("sr-only"))
        .map((node) => Number(node.tagName.slice(1))),
    );
  expect(levels.filter((level) => level === 1), `h1 count, outline ${levels.join(",")}`).toHaveLength(1);
  expect(levels[0], `first heading, outline ${levels.join(",")}`).toBe(1);
  for (let i = 1; i < levels.length; i++) {
    expect(levels[i] - levels[i - 1], `heading order ${levels.join(",")}`).toBeLessThanOrEqual(1);
  }
}

/** The focused element shows a visible focus indicator (an outline of at least 2px, or a ring). */
export async function expectVisibleFocus(page: Page): Promise<void> {
  const focus = await page.evaluate(() => {
    const element = document.activeElement as HTMLElement | null;
    if (!element || element === document.body) return { ok: false, what: "nothing focused" };
    const style = getComputedStyle(element);
    const outline = style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2;
    const ring = style.boxShadow !== "none";
    return { ok: outline || ring, what: element.outerHTML.slice(0, 120) };
  });
  expect(focus.ok, `visible focus indicator on ${focus.what}`).toBe(true);
}

/**
 * The page must not scroll sideways at the current viewport width. Compares with the layout
 * width, not window.innerWidth: with mobile emulation innerWidth grows with the overflow.
 */
export async function expectNoHorizontalScroll(page: Page, where = page.url()): Promise<void> {
  const { overflow, widest } = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const beyond = [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > width + 1);
    return {
      overflow: document.documentElement.scrollWidth - width,
      widest: beyond.slice(-3).map((e) => `<${e.tagName.toLowerCase()} class="${e.getAttribute("class") ?? ""}">`),
    };
  });
  expect(overflow, `horizontal overflow on ${where}, past the edge: ${widest.join(" ")}`).toBeLessThanOrEqual(0);
}

/** Server actions and first-time dev-server compiles can be slow on a busy machine. */
export const SLOW = { timeout: 60_000 } as const;
