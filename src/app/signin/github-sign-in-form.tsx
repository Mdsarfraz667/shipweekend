"use client";

import { useActionState } from "react";
import { SubmitButton } from "@/components/ui";
import { signInWithGithub, type GithubSignInState } from "@/server/auth/actions";
import { HAS_CALLBACK_FIELD } from "./sign-in-target";

/** "Continue with GitHub". Stays on the page only to say why sign-in could not start. */
export function GithubSignInForm({ callbackUrl, hasCallbackUrl }: { callbackUrl: string; hasCallbackUrl: string }) {
  const [state, action] = useActionState<GithubSignInState, FormData>(signInWithGithub, {});

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="callbackUrl" value={callbackUrl} />
      <input type="hidden" name={HAS_CALLBACK_FIELD} value={hasCallbackUrl} />
      {state.message ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {state.message}
        </p>
      ) : null}
      <SubmitButton className="w-full" pendingLabel="Redirecting to GitHub…">
        Continue with GitHub
      </SubmitButton>
    </form>
  );
}
