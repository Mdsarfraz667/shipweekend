import { test as setup } from "@playwright/test";
import { signInAs, signOut, uniqueUsername } from "./helpers";

// `next dev` compiles routes on first request. Compile the shared routes once,
// before the parallel projects start, so tests do not race the compiler.
setup("warm up dev server routes", async ({ page }) => {
  setup.setTimeout(180_000);
  for (const path of ["/", "/signin", "/settings/profile"]) {
    await page.goto(path);
  }
  await signInAs(page, uniqueUsername("warmup"));
  await signOut(page);
});
