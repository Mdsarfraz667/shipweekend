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

/** Fails on any serious or critical axe violation (WCAG 2.0/2.1 A and AA rules). */
export async function expectNoSeriousAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  const blocking = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(blocking.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

/** The page must not scroll sideways at the current viewport width. */
export async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

/** Server actions and first-time dev-server compiles can be slow on a busy machine. */
export const SLOW = { timeout: 60_000 } as const;
