import "dotenv/config";
import type { Page } from "@playwright/test";
import { expect, test } from "./db";
import {
  SLOW,
  expectNoHorizontalScroll,
  expectNoSeriousAxeViolations,
  signInAs,
  uniqueUsername,
  type TestGate,
} from "./helpers";

// GatePanel mounted on /settings/profile (item 1). The e2e server runs with
// GITHUB_API_MODE=mock: "gh-error…" usernames get a simulated GitHub outage.
const SETTINGS = "/settings/profile";
const PHONE = { width: 375, height: 812 };

// Sign-in, server actions and first compiles share a busy machine with other test runs.
test.describe.configure({ timeout: 180_000 });

async function openSettings(page: Page, username: string, gate: TestGate) {
  await signInAs(page, username, gate, { callbackUrl: SETTINGS, timeout: SLOW.timeout });
  await expect(page).toHaveURL(new RegExp(`${SETTINGS}$`), SLOW);
  await expect(page.getByRole("heading", { level: 1, name: "Profile settings" })).toBeVisible();
  const panel = page.getByTestId("gate-panel");
  await expect(panel.getByRole("heading", { level: 2, name: "GitHub experience check" })).toBeVisible();
  return panel;
}

async function expectPageAccessibleAtPhoneWidth(page: Page) {
  await expectNoSeriousAxeViolations(page);
  await page.setViewportSize(PHONE);
  await expectNoHorizontalScroll(page);
}

test("settings: a passing user sees the verified state", async ({ page }) => {
  const panel = await openSettings(page, uniqueUsername("ipass"), "PASSED");
  await expect(panel.getByTestId("gate-status")).toContainText("Verified developer.");
  await expect(panel.getByText("Verified developer", { exact: true })).toBeVisible();
  await expect(panel.getByRole("table")).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Re-check" })).toBeVisible();
  await expectPageAccessibleAtPhoneWidth(page);
});

test("settings: a failing user sees the numbers against the thresholds and the re-check button", async ({ page }) => {
  const panel = await openSettings(page, uniqueUsername("ifail"), "FAILED");
  await expect(panel.getByTestId("gate-status")).toContainText("Not verified yet");

  const table = panel.getByRole("table", { name: "Your GitHub numbers compared with the requirements" });
  await expect(table).toBeVisible();
  const row = (name: string) => table.getByRole("row", { name: new RegExp(`^${name}`) });
  // Test sign-in "fails" fixture: 200 days, 5 merged PRs, 40 contributions.
  await expect(row("Account age").getByRole("cell")).toHaveText(["200 days", "365 days", "165 more days of account age"]);
  await expect(row("Merged pull requests").getByRole("cell")).toHaveText(["5", "20", "15 more merged pull requests"]);
  await expect(row("Contributions").getByRole("cell")).toHaveText(["40", "200", "160 more contributions"]);
  await expect(panel.getByRole("button", { name: "Re-check" })).toBeVisible();
  await expect(panel.getByText("Verified developer", { exact: true })).toHaveCount(0);
  await expectPageAccessibleAtPhoneWidth(page);
});

test("settings: a GitHub outage (gh-error user) shows the retry state, neither pass nor fail", async ({ page }) => {
  const panel = await openSettings(page, uniqueUsername("gh-error"), "UNCHECKED");
  await expect(panel.getByTestId("gate-status")).toContainText("Not checked yet");

  await panel.getByRole("button", { name: "Check now" }).click();

  const status = panel.getByTestId("gate-status");
  await expect(status).toContainText("We could not reach GitHub", SLOW);
  await expect(status).toContainText("does not count against you");
  await expect(panel.getByRole("button", { name: "Retry" })).toBeVisible();
  await expect(panel.getByText("Verified developer", { exact: true })).toHaveCount(0);
  await expect(panel.getByText("Not verified yet")).toHaveCount(0);
  await expect(panel.getByRole("table")).toHaveCount(0);
  await expectPageAccessibleAtPhoneWidth(page);
});

test("settings: the re-check button runs a fresh check and updates the panel", async ({ page }) => {
  const panel = await openSettings(page, uniqueUsername("irecheck"), "UNCHECKED");
  await expect(panel.getByTestId("gate-status")).toContainText("Not checked yet");

  await panel.getByRole("button", { name: "Check now" }).click();
  await expect(panel.getByTestId("gate-status")).toContainText("Verified developer.", SLOW);
  await expect(panel.getByTestId("gate-recheck-message")).toHaveText(
    "Checked just now: you are a verified developer.",
  );

  // A second press inside the 60 s cooldown is refused by the server.
  await panel.getByRole("button", { name: "Re-check" }).click();
  await expect(panel.getByTestId("gate-recheck-message")).toContainText(
    /You checked recently\. You can check again in \d+ seconds?\./,
    SLOW,
  );
  await expect(panel.getByTestId("gate-status")).toContainText("Verified developer.");
});

test("settings: re-check for a failing user after the cooldown keeps the failing numbers", async ({ page, db }) => {
  const username = uniqueUsername("irefail");
  const panel = await openSettings(page, username, "FAILED");
  // Move the last check out of the 60 s cooldown (the mock client returns the stored numbers).
  // Columns hold UTC wall time (Prisma), so compute in UTC, not the session time zone.
  await db.query(`UPDATE "User" SET "gateCheckedAt" = (now() AT TIME ZONE 'UTC') - interval '10 minutes' WHERE username = $1`, [username]);

  await panel.getByRole("button", { name: "Re-check" }).click();
  await expect(panel.getByTestId("gate-recheck-message")).toHaveText("Checked just now. Your numbers are below.", SLOW);
  await expect(panel.getByTestId("gate-status")).toContainText("Not verified yet");
  await expect(panel.getByRole("table")).toBeVisible();
});
