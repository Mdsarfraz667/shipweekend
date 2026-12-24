/**
 * Development / Playwright only. Rendered only when isTestLoginEnabled() is true.
 *
 * `process.env.APP_BUILD_KIND` is replaced by a literal at build time, so in a normal
 * production build the import below is dead code and the form is not in the output (D-032).
 */
export async function TestSignInForm(props: { callbackUrl: string; hasCallbackUrl: string }) {
  if (process.env.APP_BUILD_KIND !== "production") {
    const { TestSignInFields } = await import("./test-sign-in-fields");
    return <TestSignInFields {...props} />;
  }
  return null;
}
