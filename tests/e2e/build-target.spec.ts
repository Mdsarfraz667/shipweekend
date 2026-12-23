import { expect, test } from "@playwright/test";
import { isProdTarget } from "./target";

// Also proves that E2E_TARGET really selects the server: only an e2e build has the banner (D-032).
for (const path of ["/", "/signin", "/ideas", "/no-such-page"]) {
  test(`the test-build banner on ${path} is shown exactly on the e2e production build`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole("contentinfo")).toBeVisible();
    await expect(page.getByTestId("e2e-build-banner")).toHaveCount(isProdTarget ? 1 : 0);
  });
}
