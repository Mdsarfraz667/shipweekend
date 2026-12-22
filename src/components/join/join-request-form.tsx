"use client";

import Link from "next/link";
import { useActionState, useEffect, useId, useRef } from "react";
import { Field, SubmitButton, Textarea, useFocusFirstInvalid } from "@/components/ui";
import { JOIN_LIMITS } from "@/config/join";
import { requestToJoinAction, type JoinFormState } from "@/server/actions/join-requests";
import { clearRequestSent, markRequestSent } from "./sent-flag";
import { GATE_PANEL_HREF } from "@/config/gate";

export type JoinRequestFormProps = {
  ideaId: string;
  /** Open (unfilled) roles only. */
  roles: { id: string; name: string }[];
};

const INITIAL: JoinFormState = { status: "idle" };
const GATE_MESSAGE_CODES = new Set(["GATE_FAILED", "GATE_ERROR"]);

/** "Request to join" form: one role (radio group) and an optional short message. */
export function JoinRequestForm({ ideaId, roles }: JoinRequestFormProps) {
  const [state, action] = useActionState(requestToJoinAction.bind(null, ideaId), INITIAL);
  const uid = useId();
  const roleErrorId = `${uid}-role-error`;
  const roleError = state.fieldErrors?.roleSlotId?.[0];
  const selected = state.values?.roleSlotId ?? (roles.length === 1 ? roles[0]!.id : "");
  const formRef = useRef<HTMLFormElement>(null);
  useFocusFirstInvalid(formRef, state);

  // The request failed: the status that would confirm it will not appear.
  useEffect(() => {
    if (state.status === "error") clearRequestSent(ideaId);
  }, [state, ideaId]);

  if (state.status === "success") {
    return (
      <p role="status" className="rounded-md border border-success bg-success-soft px-4 py-3 font-medium text-success">
        {state.message}
      </p>
    );
  }

  return (
    <form
      ref={formRef}
      action={action}
      onSubmit={() => markRequestSent(ideaId)}
      className="space-y-4"
      aria-labelledby={`${uid}-title`}
      noValidate
    >
      <h2 id={`${uid}-title`} className="text-lg font-bold">
        Request to join
      </h2>
      <fieldset
        role="radiogroup"
        aria-required="true"
        aria-invalid={roleError ? true : undefined}
        aria-describedby={roleError ? roleErrorId : undefined}
        className="space-y-2"
      >
        <legend className="text-sm font-semibold">
          Role<span className="text-danger" aria-hidden="true"> *</span>
        </legend>
        {roles.map((role) => (
          <label
            key={role.id}
            className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border border-line px-3 has-[:checked]:border-accent has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent"
          >
            <input
              type="radio"
              name="roleSlotId"
              value={role.id}
              required
              defaultChecked={selected === role.id}
              className="h-4 w-4 accent-accent"
            />
            {role.name}
          </label>
        ))}
        {roleError ? (
          <p id={roleErrorId} className="text-sm font-medium text-danger">
            {roleError}
          </p>
        ) : null}
      </fieldset>
      <Field
        id={`${uid}-message`}
        label="Message (optional)"
        hint={`Up to ${JOIN_LIMITS.messageMaxLength} characters: what you would work on, your availability.`}
        error={state.fieldErrors?.message}
      >
        {(p) => (
          <Textarea name="message" maxLength={JOIN_LIMITS.messageMaxLength} defaultValue={state.values?.message ?? ""} {...p} />
        )}
      </Field>
      {state.status === "error" && state.message ? (
        <div role="alert" className="text-sm font-medium text-danger">
          <p>{state.message}</p>
          {state.code && GATE_MESSAGE_CODES.has(state.code) ? (
            <p className="mt-1">
              <Link href={GATE_PANEL_HREF} className="underline">
                Check your GitHub verification
              </Link>
            </p>
          ) : null}
        </div>
      ) : null}
      <SubmitButton pendingLabel="Sending request…">Send request</SubmitButton>
    </form>
  );
}
