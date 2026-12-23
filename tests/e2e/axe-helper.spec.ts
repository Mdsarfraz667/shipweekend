import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeViolations, expectNoSeriousAxeViolations } from "./helpers";

// The shared axe helpers must wait out a title that streams in late, and must still
// fail on a page that never gets one (docs/TESTING.md, "Accessibility scans").

const TITLE_DELAY_MS = 1_500;

async function openUntitledPage(page: Page): Promise<void> {
  await page.setContent('<!doctype html><html lang="en"><body><main><h1>No title yet</h1></main></body></html>');
  expect(await page.title()).toBe("");
}

for (const [name, scan] of [
  ["expectNoSeriousAxeViolations", expectNoSeriousAxeViolations],
  ["expectNoAxeViolations", expectNoAxeViolations],
] as const) {
  test(`${name} waits for a title that arrives late`, async ({ page }) => {
    await openUntitledPage(page);
    await page.evaluate((delay) => {
      setTimeout(() => (document.title = "Late title"), delay);
    }, TITLE_DELAY_MS);
    await scan(page);
  });

  test(`${name} fails on a page that never gets a title`, async ({ page }) => {
    await openUntitledPage(page);
    await expect(scan(page)).rejects.toThrow(/never got a document title/);
  });
}
