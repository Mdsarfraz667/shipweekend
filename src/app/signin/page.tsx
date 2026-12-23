import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Card } from "@/components/ui";
import { isTestLoginEnabled } from "@/config/env";
import { safeCallbackUrl } from "@/lib/safe-redirect";
import { getCurrentUser } from "@/server/auth/session";
import { GithubSignInForm } from "./github-sign-in-form";
import { hasCallbackFieldValue } from "./sign-in-target";
import { TestSignInForm } from "./test-sign-in-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignInPage({ searchParams }: PageProps<"/signin">) {
  const { callbackUrl: raw } = await searchParams;
  const callbackUrl = safeCallbackUrl(Array.isArray(raw) ? raw[0] : raw);
  // Tells the action whether this page had a destination at all (see sign-in-target.ts).
  const hasCallbackUrl = hasCallbackFieldValue(raw);

  if (await getCurrentUser()) redirect(callbackUrl);

  return (
    <div className="mx-auto max-w-md space-y-6">
      <div>
        <h1 className="text-2xl">Sign in to ShipWeekend</h1>
        <p className="mt-2 text-ink-muted">
          We use your GitHub account to show your profile and check your experience. We only ask to read
          your public profile and email.
        </p>
      </div>
      <Card className="space-y-4">
        <GithubSignInForm callbackUrl={callbackUrl} hasCallbackUrl={hasCallbackUrl} />
      </Card>
      {isTestLoginEnabled() ? (
        <Card className="border-dashed">
          <TestSignInForm callbackUrl={callbackUrl} hasCallbackUrl={hasCallbackUrl} />
        </Card>
      ) : null}
    </div>
  );
}
