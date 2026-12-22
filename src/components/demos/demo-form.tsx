"use client";

import Link from "next/link";
import { useActionState, useRef } from "react";
import { Field, Input, SubmitButton, Textarea, useFocusFirstInvalid } from "@/components/ui";
import { DEMO_LIMITS } from "@/config/demos";
import { submitDemoAction, type DemoFormState, type DemoFormValues } from "@/server/actions/demos";

type DemoFormProps = {
  teamId: string;
  /** Current demo values when editing; undefined for a first submit. */
  initial?: DemoFormValues;
  /** Existing demo id, for the "view in gallery" link. */
  demoId?: string;
};

const INITIAL_STATE: DemoFormState = { status: "idle" };

const EMPTY_VALUES: DemoFormValues = { liveUrl: "", repoUrl: "", description: "", screenshotUrl: "" };

/** Submit / edit form for the team's demo. Validation and permissions live on the server. */
export function DemoForm({ teamId, initial, demoId }: DemoFormProps) {
  const [state, formAction] = useActionState(submitDemoAction, INITIAL_STATE);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusFirstInvalid(formRef, state);
  const values = state.values ?? initial ?? EMPTY_VALUES;
  const errors = state.fieldErrors ?? {};
  const savedDemoId = state.demoId ?? demoId;
  const isEdit = Boolean(initial) || state.status === "success";

  return (
    <form ref={formRef} action={formAction} noValidate className="space-y-5" aria-describedby="demo-form-note">
      <input type="hidden" name="teamId" value={teamId} />
      <p id="demo-form-note" className="text-sm text-ink-muted">
        Links must start with https://. Any team member can edit the demo until the weekend closes (Monday 00:00 UTC).
      </p>

      <Field id="demo-liveUrl" label="Live demo URL" required error={errors.liveUrl}>
        {(p) => (
          <Input {...p} name="liveUrl" type="url" inputMode="url" autoComplete="url" defaultValue={values.liveUrl} placeholder="https://" maxLength={DEMO_LIMITS.urlMaxLength} />
        )}
      </Field>

      <Field id="demo-repoUrl" label="Repository URL" required error={errors.repoUrl}>
        {(p) => (
          <Input {...p} name="repoUrl" type="url" inputMode="url" defaultValue={values.repoUrl} placeholder="https://github.com/…" maxLength={DEMO_LIMITS.urlMaxLength} />
        )}
      </Field>

      <Field
        id="demo-screenshotUrl"
        label="Screenshot URL"
        hint="Optional. A direct https link to an image (16:9 looks best)."
        error={errors.screenshotUrl}
      >
        {(p) => (
          <Input {...p} name="screenshotUrl" type="url" inputMode="url" defaultValue={values.screenshotUrl} placeholder="https://" maxLength={DEMO_LIMITS.urlMaxLength} />
        )}
      </Field>

      <Field
        id="demo-description"
        label="What did you build?"
        required
        hint={`${DEMO_LIMITS.descriptionMin}–${DEMO_LIMITS.descriptionMax} characters.`}
        error={errors.description}
      >
        {(p) => (
          <Textarea {...p} name="description" rows={5} defaultValue={values.description} maxLength={DEMO_LIMITS.descriptionMax} />
        )}
      </Field>

      {state.status === "error" && state.message ? (
        <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm font-medium text-danger">
          {state.message}
        </p>
      ) : null}
      {/* Always rendered, so screen readers announce the message when it appears. */}
      <div role="status">
        {state.status === "success" && state.message ? (
          <p className="rounded-md bg-success-soft px-3 py-2 text-sm font-medium text-success">{state.message}</p>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton pendingLabel="Saving…">{isEdit ? "Save changes" : "Submit demo"}</SubmitButton>
        {savedDemoId ? (
          <Link href={`/demos/${savedDemoId}`} className="inline-flex min-h-11 items-center font-semibold">
            View in the gallery
          </Link>
        ) : null}
      </div>
    </form>
  );
}
