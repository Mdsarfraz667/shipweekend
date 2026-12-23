import { expect, test } from "@playwright/test";
import { signInAs, uniqueUsername } from "./helpers";
import { isProdTarget } from "./target";

// Also proves that E2E_TARGET really selects the server: only an e2e build has the banner (D-032).
for (const path of ["/", "/signin", "/ideas", "/no-such-page"]) {
  test(`the test-build banner on ${path} is shown exactly on the e2e production build`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole("contentinfo")).toBeVisible();
    await expect(page.getByTestId("e2e-build-banner")).toHaveCount(isProdTarget ? 1 : 0);
  });
}

test("the main pages load without an uncaught error or a console error (hydration, blocked files)", async ({ page, baseURL }) => {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(`${page.url()} uncaught: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    // Demos made by parallel tests link to screenshots on hosts that do not exist: only this
    // server's own files count. Script errors are located in our own files, so they stay.
    const { url } = message.location();
    const isForeignFile = message.text().startsWith("Failed to load resource") && !url.startsWith(`${baseURL}/`);
    if (!isForeignFile) problems.push(`${page.url()} console: ${message.text()} (${url})`);
  });

  for (const path of ["/", "/ideas", "/demos", "/signin"]) await page.goto(path, { waitUntil: "load" });
  await signInAs(page, uniqueUsername("console"));
  for (const path of ["/", "/dashboard", "/ideas/new", "/settings/profile", "/notifications"]) {
    await page.goto(path, { waitUntil: "load" });
    await expect(page.getByTestId("current-user")).toBeVisible();
  }
  expect(problems).toEqual([]);
});
