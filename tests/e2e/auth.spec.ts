import { expect, test } from "@playwright/test";
import { signInAs, signOut, uniqueUsername } from "./helpers";

test("signed-out visitor to a protected page is redirected to sign-in", async ({ page }) => {
  await page.goto("/settings/profile");
  await expect(page).toHaveURL(/\/signin\?callbackUrl=%2Fsettings%2Fprofile$/);
  await expect(page.getByRole("heading", { name: "Sign in to ShipWeekend" })).toBeVisible();
});

test("test sign-in lands on the protected page, header shows the user, sign-out works", async ({ page }) => {
  const username = uniqueUsername();
  await page.goto("/settings/profile");
  await signInAs(page, username);

  await expect(page).toHaveURL(/\/settings\/profile$/);
  await expect(page.getByRole("heading", { name: "Profile settings" })).toBeVisible();
  await expect(page.getByTestId("current-user")).toContainText(username);

  await signOut(page);
  await page.goto("/settings/profile");
  await expect(page).toHaveURL(/\/signin/);
});

test("an external callbackUrl is ignored", async ({ page }) => {
  const username = uniqueUsername();
  await page.goto(`/signin?callbackUrl=${encodeURIComponent("https://evil.example.com/")}`);
  await signInAs(page, username);
  await expect(page).toHaveURL(/^http:\/\/localhost:\d+\/$/);
});

test("invalid username shows an error on the field", async ({ page }) => {
  await page.goto("/signin");
  await page.getByLabel("Username").fill("-bad-");
  await page.getByRole("button", { name: "Sign in for testing" }).click();
  await expect(page.getByLabel("Username")).toHaveAttribute("aria-invalid", "true");
});
