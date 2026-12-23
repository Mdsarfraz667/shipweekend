import type { Page } from "@playwright/test";
import { signUnsubscribeToken } from "../../src/server/email/unsubscribe-token";
import { expect, test, type Pool } from "./db";
import {
  SLOW,
  expectNoAxeViolations,
  expectNoHorizontalScroll,
  expectPageStructure,
  expectVisibleFocus,
  signInAs,
  uniqueUsername,
} from "./helpers";
import { seedUser } from "./seed";

// D-033: the email switch on /settings/profile and the unsubscribe link from an email.
test.describe.configure({ timeout: 180_000 });

const NARROWEST = { width: 320, height: 800 };
/** The same secret playwright.config.ts gives the server. */
const SECRET = process.env.AUTH_SECRET ?? "e2e-only-placeholder-secret-not-for-production";

/** Structure, axe and no sideways scroll at the project's width and at 320 px. */
async function audit(page: Page, title: RegExp): Promise<void> {
  await expectPageStructure(page, title);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolations(page);
  const original = page.viewportSize();
  await page.setViewportSize(NARROWEST);
  await expectNoHorizontalScroll(page);
  await expectNoAxeViolations(page, `${page.url()} at 320px`);
  if (original) await page.setViewportSize(original);
}

async function wantsEmail(db: Pool, userId: string): Promise<boolean> {
  const { rows } = await db.query(`SELECT "emailNotifications" FROM "User" WHERE id = $1`, [userId]);
  return rows[0].emailNotifications;
}

test("the email switch works by keyboard and keeps its value", async ({ page, db }) => {
  const address = `long.address.for.wrapping.${uniqueUsername("mail")}@private.example.test`;
  const user = await seedUser(db, { prefix: "mail", email: address });
  await signInAs(page, user.username, "PASSED", { callbackUrl: "/settings/profile", timeout: SLOW.timeout });

  const section = page.getByRole("region", { name: "Emails" });
  const box = section.getByRole("checkbox", { name: "Email me about join requests" });
  await expect(box).toBeChecked(SLOW);
  // A production build has no provider yet, so it must not name the address as a destination.
  await expect(section).toContainText(new RegExp(`Emails go to ${address}|Email notifications are not available yet`));
  await audit(page, /^Profile settings/);

  for (const on of [false, true]) {
    // Arrive with real key presses: the browser shows no focus ring for a scripted focus after a click.
    await box.focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(box).toBeFocused();
    await expectVisibleFocus(page);
    await page.keyboard.press("Space");
    await page.keyboard.press("Tab");
    await expect(section.getByRole("button", { name: "Save email setting" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(section.getByRole("status")).toHaveText(on ? "Emails are on." : "Emails are off.", SLOW);
    await expect(box).toBeChecked({ checked: on });
    expect(await wantsEmail(db, user.id)).toBe(on);
    await page.reload();
    await expect(box).toBeChecked({ checked: on, ...SLOW });
  }
});

test("the unsubscribe link works signed out: opening it changes nothing, the button does", async ({ page, db }) => {
  const user = await seedUser(db, { prefix: "unsub", email: `${uniqueUsername("unsub")}@private.example.test` });
  const link = `/unsubscribe?token=${signUnsubscribeToken(user.id, SECRET)}`;

  await page.goto(link, SLOW);
  await expect(page.getByRole("heading", { level: 1, name: "Turn off emails?" })).toBeVisible(SLOW);
  await audit(page, /^Email settings/);
  expect(await wantsEmail(db, user.id)).toBe(true);

  const button = page.getByRole("button", { name: "Turn off emails" });
  await button.focus();
  await expectVisibleFocus(page);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Emails are off" })).toBeVisible(SLOW);
  await expect(page).toHaveURL(new RegExp(`/unsubscribe\\?token=${user.id}\\.`));
  expect(await wantsEmail(db, user.id)).toBe(false);
  await audit(page, /^Email settings/);

  await page.goto(link, SLOW);
  await expect(page.getByRole("heading", { level: 1, name: "Emails are off" })).toBeVisible(SLOW);
});

test("a wrong unsubscribe link says so and offers no button", async ({ page }) => {
  await page.goto("/unsubscribe?token=someone.else", SLOW);
  await expect(page.getByRole("heading", { level: 1, name: "This link does not work" })).toBeVisible(SLOW);
  await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);
  await audit(page, /^Email settings/);
});
