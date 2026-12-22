import { test as setup } from "@playwright/test";
import { signInAs, signOut, uniqueUsername } from "./helpers";

/** Public routes compiled before the parallel projects start (unknown ids still compile the route). */
const PUBLIC_ROUTES = [
  "/",
  "/signin",
  "/settings/profile",
  "/demos",
  "/demos/warmup-unknown-id",
  "/ideas",
  "/ideas/warmup-unknown-id",
  "/teams/warmup-unknown-id",
  "/u/warmup-unknown-user",
] as const;

/** Routes that only render fully for a signed-in user (the proxy redirects signed-out visitors). */
const SIGNED_IN_ROUTES = ["/settings/profile", "/onboarding", "/ideas/new", "/dashboard"] as const;

// `next dev` compiles routes on first request. Compile the shared routes once,
// before the parallel projects start, so tests do not race the compiler.
setup("warm up dev server routes", async ({ page }) => {
  setup.setTimeout(300_000);
  for (const path of PUBLIC_ROUTES) {
    await page.goto(path, { timeout: 120_000 });
  }
  await signInAs(page, uniqueUsername("warmup"));
  for (const path of SIGNED_IN_ROUTES) {
    await page.goto(path, { timeout: 120_000 });
  }
  await signOut(page);
});
