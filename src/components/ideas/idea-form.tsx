"use client";

import { useActionState, useRef, useState } from "react";
import { Field, Input, Select, SubmitButton, Textarea, useFocusFirstInvalid } from "@/components/ui";
import { IDEA_LIMITS } from "@/config/ideas";
import { formatWeekendDate } from "@/lib/format-date";
import { IDEA_FORM_FIELDS } from "@/lib/ideas-form";
import type { IdeaFormState } from "@/server/actions/ideas";
import { RoleSlotsFieldset, type RoleRow } from "./role-slots-fieldset";

export type IdeaFormValues = {
  title: string;
  problem: string;
  /** Comma-separated, as typed. */
  stack: string;
  weekendDate: string;
  roles: RoleRow[];
};

export const EMPTY_IDEA_VALUES: IdeaFormValues = { title: "", problem: "", stack: "", weekendDate: "", roles: [] };

type IdeaFormProps = {
  action: (state: IdeaFormState, formData: FormData) => Promise<IdeaFormState>;
  initialValues: IdeaFormValues;
  /** Saturdays offered in the picker ("YYYY-MM-DD"). */
  weekendOptions: string[];
  submitLabel: string;
  pendingLabel: string;
};

/** Errors for a field and its children ("stack" also collects "stack.0"). */
function errorsFor(fieldErrors: Record<string, string[]> | undefined, field: string): string[] | undefined {
  if (!fieldErrors) return undefined;
  const messages = Object.entries(fieldErrors)
    .filter(([key]) => key === field || key.startsWith(`${field}.`))
    .flatMap(([, list]) => list);
  return messages.length > 0 ? [...new Set(messages)] : undefined;
}

/**
 * Shared by /ideas/new and /ideas/[id]/edit. Inputs are uncontrolled (text typed before
 * hydration is kept), but `defaultValue` follows what was typed, so React's automatic form
 * reset after a failed submit restores the user's values instead of clearing them.
 */
export function IdeaForm({ action, initialValues, weekendOptions, submitLabel, pendingLabel }: IdeaFormProps) {
  const [state, formAction] = useActionState<IdeaFormState, FormData>(action, {});
  const [values, setValues] = useState(initialValues);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusFirstInvalid(formRef, state);
  const set = (field: keyof Omit<IdeaFormValues, "roles">) => (value: string) =>
    setValues((current) => ({ ...current, [field]: value }));

  const options = weekendOptions.includes(values.weekendDate) || !values.weekendDate
    ? weekendOptions
    : [values.weekendDate, ...weekendOptions];
  const errors = state.fieldErrors;

  return (
    <form ref={formRef} action={formAction} className="space-y-6" noValidate aria-describedby={state.message ? "idea-form-message" : undefined}>
      {state.message ? (
        <p id="idea-form-message" role="alert" className="rounded-md bg-danger-soft px-4 py-3 font-medium text-danger">
          {state.message}
        </p>
      ) : null}

      <Field id="idea-title" label="Title" error={errorsFor(errors, "title")} required>
        {(p) => (
          <Input
            name={IDEA_FORM_FIELDS.title}
            defaultValue={values.title}
            onChange={(e) => set("title")(e.target.value)}
            maxLength={IDEA_LIMITS.titleMax}
            required
            {...p}
          />
        )}
      </Field>

      <Field
        id="idea-problem"
        label="Problem"
        hint={`What problem does it solve, and for whom? ${IDEA_LIMITS.problemMin}–${IDEA_LIMITS.problemMax} characters.`}
        error={errorsFor(errors, "problem")}
        required
      >
        {(p) => (
          <Textarea
            name={IDEA_FORM_FIELDS.problem}
            defaultValue={values.problem}
            onChange={(e) => set("problem")(e.target.value)}
            maxLength={IDEA_LIMITS.problemMax}
            rows={5}
            required
            {...p}
          />
        )}
      </Field>

      <Field
        id="idea-stack"
        label="Stack"
        hint={`Comma-separated, up to ${IDEA_LIMITS.stackMax}. For example: typescript, postgres, next.js`}
        error={errorsFor(errors, "stack")}
        required
      >
        {(p) => (
          <Input
            name={IDEA_FORM_FIELDS.stack}
            defaultValue={values.stack}
            onChange={(e) => set("stack")(e.target.value)}
            autoComplete="off"
            required
            {...p}
          />
        )}
      </Field>

      <Field
        id="idea-weekend"
        label="Weekend"
        hint="The Saturday the weekend starts (dates are in UTC)."
        error={errorsFor(errors, "weekendDate")}
        required
      >
        {(p) => (
          <Select
            name={IDEA_FORM_FIELDS.weekendDate}
            defaultValue={values.weekendDate}
            onChange={(e) => set("weekendDate")(e.target.value)}
            required
            {...p}
          >
            <option value="">Choose a Saturday</option>
            {options.map((iso) => (
              <option key={iso} value={iso}>
                {formatWeekendDate(iso)}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <RoleSlotsFieldset initialRows={initialValues.roles} fieldErrors={errors} />

      <SubmitButton pendingLabel={pendingLabel}>{submitLabel}</SubmitButton>
    </form>
  );
}
