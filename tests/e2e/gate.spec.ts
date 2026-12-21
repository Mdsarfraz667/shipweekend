import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { signInAs, uniqueUsername, type TestGate } from "./helpers";

// The e2e server runs with GITHUB_API_MODE=mock (playwright.config.ts): see src/server/github/mock-client.ts.
const PREVIEW = "/dev/gate-preview";

async function openPreview(page: Page, username: string, gate: TestGate) {
  await page.goto(`/signin?callbackUrl=${encodeURIComponent(PREVIEW)}`);
  await signInAs(page, username, gate);
  await expect(page).toHaveURL(new RegExp(`${PREVIEW}$`));
  await expect(page.getByRole("heading", { name: "GitHub experience check" })).toBeVisible();
}

async function expectNoSeriousAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .include("[data-testid=gate-panel]")
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  const blocking = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(blocking.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

test("a passing user sees the verified state", async ({ page }) => {
  await openPreview(page, uniqueUsername("pass"), "PASSED");
  const status = page.getByTestId("gate-status");
  await expect(status).toContainText("Verified developer");
  await expect(status).toHaveAttribute("role", "status");
  await expect(page.getByRole("table")).toHaveCount(0);
  await expectNoSeriousAxeViolations(page);
});

test("a failing user sees each number against its threshold with the gap", async ({ page }) => {
  await openPreview(page, uniqueUsername("fail"), "FAILED");
  await expect(page.getByTestId("gate-status")).toContainText("Not verified yet");

  const table = page.getByRole("table", { name: "Your GitHub numbers compared with the requirements" });
  await expect(table).toBeVisible();
  const row = (name: string) => table.getByRole("row", { name: new RegExp(`^${name}`) });
  // Test sign-in "fails" fixture: 200 days, 5 merged PRs, 40 contributions.
  await expect(row("Account age").getByRole("cell")).toHaveText(["200 days", "365 days", "165 more days of account age"]);
  await expect(row("Merged pull requests").getByRole("cell")).toHaveText(["5", "20", "15 more merged pull requests"]);
  await expect(row("Contributions").getByRole("cell")).toHaveText(["40", "200", "160 more contributions"]);
  await expect(page.getByText(/^You would qualify with 165 more days of account age, 15 more merged pull requests and 160 more contributions\.$/)).toBeVisible();
  await expect(page.getByText("You can still sign in, edit your profile and browse ideas.")).toBeVisible();
  await expectNoSeriousAxeViolations(page);
});

test("a GitHub outage shows the retry state: neither verified nor failed", async ({ page }) => {
  await openPreview(page, uniqueUsername("gh-error"), "UNCHECKED");
  await expect(page.getByTestId("gate-status")).toContainText("Not checked yet");
  await expectNoSeriousAxeViolations(page);

  await page.getByRole("button", { name: "Check now" }).click();

  const status = page.getByTestId("gate-status");
  await expect(status).toContainText("We could not reach GitHub");
  await expect(status).toContainText("does not count against you");
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  await expect(page.getByText("Verified developer")).toHaveCount(0);
  await expect(page.getByText("Not verified yet")).toHaveCount(0);
  await expect(page.getByRole("table")).toHaveCount(0);
  await expectNoSeriousAxeViolations(page);
});

test("pressing re-check twice quickly shows the cooldown message", async ({ page }) => {
  await openPreview(page, uniqueUsername("cool"), "UNCHECKED");

  await page.getByRole("button", { name: "Check now" }).click();
  await expect(page.getByTestId("gate-status")).toContainText("Verified developer");

  await page.getByRole("button", { name: "Re-check" }).click();
  await expect(page.getByTestId("gate-recheck-message")).toContainText(
    /You checked recently\. You can check again in \d+ seconds?\./,
  );
  await expect(page.getByTestId("gate-status")).toContainText("Verified developer");
});

test("the re-check button works from the keyboard", async ({ page, isMobile }) => {
  test.skip(isMobile, "keyboard navigation is checked on desktop");
  await openPreview(page, uniqueUsername("kbd"), "UNCHECKED");
  const button = page.getByRole("button", { name: "Check now" });
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("gate-status")).toContainText("Verified developer");
});
