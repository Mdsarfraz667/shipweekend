"use server";

import { headers } from "next/headers";
import { AuthError } from "next-auth";
import { signIn, signOut, TEST_LOGIN_PROVIDER_ID } from "@/auth";
import { isTestLoginEnabled } from "@/config/env";
import { safeCallbackUrl } from "@/lib/safe-redirect";
import { testLoginSchema } from "@/server/auth/test-login";
import { zodFieldErrors } from "@/server/result";

export type TestSignInState = {
  message?: string;
  fieldErrors?: Record<string, string[]>;
};

/**
 * Where to go after signing in. A sign-in started from a plain "/signin" (no
 * callbackUrl in the page URL, e.g. the header's "Sign in" link) goes through
 * /onboarding, which shows the profile form to users whose profile is not
 * complete and forwards everyone else to `next`. A sign-in with an explicit
 * callbackUrl goes straight there (still passed through safeCallbackUrl).
 * The sign-in page always posts a normalised callbackUrl, so the only way to
 * tell "no callbackUrl" apart is the sign-in page URL in the Referer header;
 * when that header is missing we keep the plain target.
 */
async function postSignInTarget(formData: FormData): Promise<string> {
  const target = safeCallbackUrl(formData.get("callbackUrl"));
  if (target !== "/") return target;
  const referer = (await headers()).get("referer");
  if (!referer) return target;
  try {
    const page = new URL(referer);
    if (page.pathname !== "/signin" || page.searchParams.has("callbackUrl")) return target;
  } catch {
    return target;
  }
  return `/onboarding?next=${encodeURIComponent(target)}`;
}

export async function signInWithGithub(formData: FormData): Promise<void> {
  const redirectTo = await postSignInTarget(formData);
  await signIn("github", { redirectTo });
}

export async function testSignIn(
  _prev: TestSignInState,
  formData: FormData,
): Promise<TestSignInState> {
  if (!isTestLoginEnabled()) return { message: "Test sign-in is disabled." };

  const parsed = testLoginSchema.safeParse({
    username: formData.get("username"),
    gate: formData.get("gate"),
  });
  if (!parsed.success) {
    return { message: "Please fix the highlighted fields.", fieldErrors: zodFieldErrors(parsed.error) };
  }

  const redirectTo = await postSignInTarget(formData);
  try {
    // On success this throws Next's redirect, which must propagate.
    await signIn(TEST_LOGIN_PROVIDER_ID, { ...parsed.data, redirectTo });
  } catch (error) {
    if (error instanceof AuthError) return { message: "Sign-in failed. Please try again." };
    throw error;
  }
  return {};
}

export async function signOutAction(): Promise<void> {
  await signOut({ redirectTo: "/" });
}
