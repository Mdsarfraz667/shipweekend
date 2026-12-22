import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { signInAs, signOut, uniqueUsername } from "./helpers";

/** Signs in from a plain /signin (no callbackUrl), which routes new users through onboarding. */
async function signInNewUser(page: Page, username: string): Promise<void> {
  await page.goto("/signin");
  await signInAs(page, username);
  await expect(page).toHaveURL(/\/onboarding\?next=%2F$/, NAVIGATION_TIMEOUT);
  await expect(page.getByRole("heading", { name: "Set up your developer profile" })).toBeVisible();
}

async function completeOnboarding(page: Page, bio: string): Promise<void> {
  await page.getByLabel("Bio").fill(bio);
  await page.getByRole("checkbox", { name: "TypeScript" }).check();
  await page.getByRole("checkbox", { name: "PostgreSQL" }).check();
  await page.getByLabel("Experience level").selectOption("ADVANCED");
  await page.getByLabel("Time zone").selectOption("Europe/Berlin");
  await page.getByLabel("Weekend availability").selectOption("SATURDAY_ONLY");
  await page.getByRole("button", { name: "Save and continue" }).click();
}

/** Navigations after a form submit can wait on a first-time dev-server compile. */
const NAVIGATION_TIMEOUT = { timeout: 30_000 };

async function expectNoSeriousAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  const blocking = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(blocking.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test("new user: onboarding errors, completion, public profile, settings edit, signed-out view", async ({ page }) => {
  const username = uniqueUsername("prof");
  await signInNewUser(page, username);

  // Invalid submit: nothing chosen.
  await page.getByRole("button", { name: "Save and continue" }).click();
  const summary = page.getByRole("alert").filter({ hasText: "Please fix the highlighted fields." });
  await expect(summary).toBeVisible();
  await expect(summary).toBeFocused();
  await expect(summary.getByRole("link", { name: /Skills: Choose at least one skill/ })).toBeVisible();
  await expect(page.getByLabel("Experience level")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByLabel("Time zone")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByLabel("Weekend availability")).toHaveAttribute("aria-invalid", "true");
  await expect(page).toHaveURL(/\/onboarding/, NAVIGATION_TIMEOUT);

  // Valid submit → public profile.
  await completeOnboarding(page, "I build developer tools on weekends.");
  await expect(page).toHaveURL(new RegExp(`/u/${username}$`), NAVIGATION_TIMEOUT);
  await expect(page.getByRole("heading", { level: 1, name: username })).toBeVisible();
  await expect(page.getByText("I build developer tools on weekends.")).toBeVisible();
  const skills = page.getByRole("list", { name: "Skills" });
  await expect(skills).toContainText("TypeScript");
  await expect(skills).toContainText("PostgreSQL");
  await expect(page.getByText("Advanced (3–6 years)")).toBeVisible();
  await expect(page.getByText("Europe/Berlin")).toBeVisible();
  await expect(page.getByText("Saturday only")).toBeVisible();
  await expect(page.getByTestId("verified-badge")).toHaveText(/Verified developer/);
  await expect(page.getByRole("heading", { name: "Shipped projects", exact: true })).toBeVisible();
  await expect(page.getByText("Not enough data yet")).toBeVisible();

  // Onboarding is done: visiting it again goes to settings.
  await page.goto("/onboarding");
  await expect(page).toHaveURL(/\/settings\/profile$/, NAVIGATION_TIMEOUT);

  // Edit in settings (pre-filled), see the success message.
  await page.goto(`/u/${username}`);
  await page.getByRole("link", { name: "Edit profile" }).click();
  await expect(page).toHaveURL(/\/settings\/profile$/, NAVIGATION_TIMEOUT);
  await expect(page.getByLabel("Bio")).toHaveValue("I build developer tools on weekends.");
  await expect(page.getByRole("checkbox", { name: "TypeScript" })).toBeChecked();
  await expect(page.getByLabel("Time zone")).toHaveValue("Europe/Berlin");
  await page.getByLabel("Bio").fill("Now shipping Rust CLIs.");
  await page.getByRole("checkbox", { name: "Rust" }).check();
  await page.getByLabel("Weekend availability").selectOption("FLEXIBLE");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Your profile has been saved." })).toBeVisible();
  await expect(page.getByLabel("Bio")).toHaveValue("Now shipping Rust CLIs.");
  await expect(page.getByRole("heading", { name: "GitHub experience check" })).toBeVisible();

  // Signed-out visitor sees the public profile without the edit link.
  await signOut(page);
  await page.goto(`/u/${username}`);
  await expect(page.getByText("Now shipping Rust CLIs.")).toBeVisible();
  await expect(page.getByRole("list", { name: "Skills" })).toContainText("Rust");
  await expect(page.getByText("Flexible")).toBeVisible();
  await expect(page.getByRole("link", { name: "Edit profile" })).toHaveCount(0);
});

test("a profile URL with different letter case redirects to the canonical username", async ({ page }) => {
  const username = uniqueUsername("case");
  await signInNewUser(page, username);
  await completeOnboarding(page, "Case test.");
  await expect(page).toHaveURL(new RegExp(`/u/${username}$`), NAVIGATION_TIMEOUT);
  await page.goto(`/u/${username.toUpperCase()}`);
  await expect(page).toHaveURL(new RegExp(`/u/${username}$`), NAVIGATION_TIMEOUT);
});

test("unknown username shows the not-found page", async ({ page }) => {
  // The root loading.tsx streams the shell first, so the HTTP status is already 200 when
  // notFound() runs; Next marks the page noindex instead. We assert what users and crawlers see.
  await page.goto(`/u/${uniqueUsername("ghost")}`);
  await expect(page.getByRole("heading", { name: "No developer with that username" })).toBeVisible();
  await expect(page.locator('meta[name="robots"][content*="noindex"]').first()).toBeAttached();
});

test("onboarding continues to the original page when one was given", async ({ page }) => {
  const username = uniqueUsername("next");
  await signInAs(page, username);
  await page.goto("/onboarding?next=%2Fsettings%2Fprofile");
  await completeOnboarding(page, "Going to settings next.");
  await expect(page).toHaveURL(/\/settings\/profile$/, NAVIGATION_TIMEOUT);
});

test("an external next is ignored by onboarding", async ({ page }) => {
  const username = uniqueUsername("evil");
  await signInAs(page, username);
  await page.goto(`/onboarding?next=${encodeURIComponent("https://evil.example.com/")}`);
  await completeOnboarding(page, "No open redirects.");
  await expect(page).toHaveURL(new RegExp(`/u/${username}$`), NAVIGATION_TIMEOUT);
});

test("onboarding, settings and public profile have no serious axe violations and fit 375px", async ({ page }) => {
  const username = uniqueUsername("axe");
  await signInNewUser(page, username);
  await page.setViewportSize({ width: 375, height: 812 });

  await expectNoSeriousAxeViolations(page);
  await expectNoHorizontalScroll(page);

  // Error state too.
  await page.getByRole("button", { name: "Save and continue" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Please fix" })).toBeVisible();
  await expectNoSeriousAxeViolations(page);

  await completeOnboarding(page, "Accessible profile.");
  await expect(page).toHaveURL(new RegExp(`/u/${username}$`), NAVIGATION_TIMEOUT);
  await expectNoSeriousAxeViolations(page);
  await expectNoHorizontalScroll(page);

  await page.goto("/settings/profile");
  await expect(page.getByRole("heading", { name: "Profile settings" })).toBeVisible();
  await expectNoSeriousAxeViolations(page);
  await expectNoHorizontalScroll(page);
});

test("the profile form can be completed with the keyboard only", async ({ page, isMobile }) => {
  test.skip(isMobile, "keyboard navigation is checked on desktop");
  const username = uniqueUsername("kbd");
  await signInNewUser(page, username);

  await page.getByLabel("Bio").focus();
  await page.keyboard.type("Keyboard user.");
  await page.keyboard.press("Tab"); // first skill checkbox (TypeScript)
  await expect(page.getByRole("checkbox", { name: "TypeScript" })).toBeFocused();
  await page.keyboard.press("Space");
  // Type-ahead selects an option in a focused <select> without opening it.
  await page.getByLabel("Experience level").focus();
  await page.keyboard.type("Begin");
  await expect(page.getByLabel("Experience level")).toHaveValue("BEGINNER");
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Time zone")).toBeFocused();
  await page.keyboard.type("Europe/Paris");
  await expect(page.getByLabel("Time zone")).toHaveValue("Europe/Paris");
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Weekend availability")).toBeFocused();
  await page.keyboard.type("Flex");
  await expect(page.getByLabel("Weekend availability")).toHaveValue("FLEXIBLE");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Save and continue" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/u/${username}$`), NAVIGATION_TIMEOUT);
  await expect(page.getByText("Keyboard user.")).toBeVisible();
});
