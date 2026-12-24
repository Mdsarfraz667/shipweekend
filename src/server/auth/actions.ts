"use server";

import { headers } from "next/headers";
import { AuthError } from "next-auth";
import { signIn, signOut, TEST_LOGIN_PROVIDER_ID } from "@/auth";
import { isTestLoginEnabled } from "@/config/env";
import { RATE_LIMITS, type RateLimitRule } from "@/config/rate-limits";
import { postSignInTarget } from "@/app/signin/sign-in-target";
import { testLoginSchema } from "@/server/auth/test-login";
import { clientSubject } from "@/server/rate-limit/client-subject";
import { enforceRateLimit } from "@/server/rate-limit/guard";
import { zodFieldErrors, type ErrorCode } from "@/server/result";

export type TestSignInState = {
  message?: string;
  fieldErrors?: Record<string, string[]>;
};

export type GithubSignInState = { message?: string; code?: ErrorCode };

async function limitByAddress(rule: RateLimitRule) {
  return enforceRateLimit(rule, clientSubject(await headers()), new Date());
}

export async function signInWithGithub(_prev: GithubSignInState, formData: FormData): Promise<GithubSignInState> {
  const limited = await limitByAddress(RATE_LIMITS.signInStart);
  if (!limited.ok) return { message: limited.error.message, code: limited.error.code };

  const redirectTo = postSignInTarget(formData);
  // Throws Next's redirect to GitHub, which must propagate.
  await signIn("github", { redirectTo });
  return {};
}

export async function testSignIn(
  _prev: TestSignInState,
  formData: FormData,
): Promise<TestSignInState> {
  // The literal comparison removes the rest of this function from a normal build (D-032).
  if (process.env.APP_BUILD_KIND === "production" || !isTestLoginEnabled()) return { message: "Test sign-in is disabled." };

  const parsed = testLoginSchema.safeParse({
    username: formData.get("username"),
    gate: formData.get("gate"),
  });
  if (!parsed.success) {
    // The field errors are shown next to the fields (and focused); a second, form-level
    // message would only repeat them.
    return { fieldErrors: zodFieldErrors(parsed.error) };
  }

  const limited = await limitByAddress(RATE_LIMITS.testSignIn);
  if (!limited.ok) return { message: limited.error.message };

  const redirectTo = postSignInTarget(formData);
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
