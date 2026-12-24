"use client";

import { useActionState, useRef } from "react";
import { Field, Input, SubmitButton, useFocusFirstInvalid } from "@/components/ui";
import { testSignIn, type TestSignInState } from "@/server/auth/actions";
import { HAS_CALLBACK_FIELD } from "./sign-in-target";

const GATE_OPTIONS = [
  { value: "PASSED", label: "Passes the GitHub gate" },
  { value: "FAILED", label: "Fails the gate" },
  { value: "UNCHECKED", label: "Unchecked" },
] as const;

/** The form itself. Import it only through test-sign-in-form.tsx, which keeps it out of normal builds. */
export function TestSignInFields({ callbackUrl, hasCallbackUrl }: { callbackUrl: string; hasCallbackUrl: string }) {
  const [state, action] = useActionState<TestSignInState, FormData>(testSignIn, {});
  const formRef = useRef<HTMLFormElement>(null);
  useFocusFirstInvalid(formRef, state);

  return (
    <form ref={formRef} action={action} className="space-y-4" aria-labelledby="test-signin-title" noValidate>
      <h2 id="test-signin-title" className="text-lg">
        Test sign-in
      </h2>
      <p className="text-sm text-ink-muted">Local development only. Pick any GitHub-style username.</p>
      <input type="hidden" name="callbackUrl" value={callbackUrl} />
      <input type="hidden" name={HAS_CALLBACK_FIELD} value={hasCallbackUrl} />
      <Field id="test-username" label="Username" error={state.fieldErrors?.username} required>
        {(p) => <Input name="username" autoComplete="off" required minLength={2} maxLength={39} {...p} />}
      </Field>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">GitHub gate</legend>
        {GATE_OPTIONS.map((option, i) => (
          <label key={option.value} className="flex min-h-11 items-center gap-2">
            <input type="radio" name="gate" value={option.value} defaultChecked={i === 0} className="h-4 w-4 accent-accent" />
            {option.label}
          </label>
        ))}
        {state.fieldErrors?.gate ? <p className="text-sm text-danger">{state.fieldErrors.gate[0]}</p> : null}
      </fieldset>
      {state.message ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {state.message}
        </p>
      ) : null}
      <SubmitButton variant="secondary" pendingLabel="Signing in…">
        Sign in for testing
      </SubmitButton>
    </form>
  );
}
