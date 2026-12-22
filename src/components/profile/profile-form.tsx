"use client";

import { useActionState, useEffect, useRef } from "react";
import { Field, Select, SubmitButton, Textarea } from "@/components/ui";
import {
  AVAILABILITIES,
  AVAILABILITY_LABELS,
  EXPERIENCE_LEVELS,
  EXPERIENCE_LEVEL_LABELS,
  PROFILE_LIMITS,
  SKILLS,
  SKILL_LABELS,
} from "@/config/profile";
import { saveProfile, type ProfileFormState, type ProfileFormValues } from "@/server/actions/profile";

type ProfileFormProps = {
  initialValues: ProfileFormValues;
  /** Rendered on the server so client and server agree on the list. */
  timeZones: string[];
  intent: "onboarding" | "settings";
  /** Onboarding only: where to continue after saving (validated again on the server). */
  next?: string;
  submitLabel: string;
};

const FIELD_ORDER = ["bio", "skills", "experienceLevel", "timezone", "availability"] as const;

const FIELD_LABELS: Record<(typeof FIELD_ORDER)[number], string> = {
  bio: "Bio",
  skills: "Skills",
  experienceLevel: "Experience level",
  timezone: "Time zone",
  availability: "Weekend availability",
};

/** The element the error summary links to for each field. */
function fieldAnchor(field: (typeof FIELD_ORDER)[number]): string {
  return field === "skills" ? `skill-${SKILLS[0]}` : field;
}

export function ProfileForm({ initialValues, timeZones, intent, next, submitLabel }: ProfileFormProps) {
  const [state, action] = useActionState<ProfileFormState, FormData>(saveProfile, { status: "idle" });
  const summaryRef = useRef<HTMLDivElement>(null);
  const values = state.values ?? initialValues;
  const errors = state.fieldErrors ?? {};
  const invalidFields = FIELD_ORDER.filter((field) => errors[field]?.length);

  // Move focus to the error summary so keyboard and screen-reader users hear what went wrong.
  useEffect(() => {
    if (state.status === "error") summaryRef.current?.focus();
  }, [state]);

  const skillErrorId = errors.skills ? "skills-error" : undefined;

  return (
    <form action={action} noValidate className="space-y-6" aria-describedby="profile-required-note">
      <input type="hidden" name="intent" value={intent} />
      {next ? <input type="hidden" name="next" value={next} /> : null}

      {state.status === "error" ? (
        <div
          ref={summaryRef}
          tabIndex={-1}
          role="alert"
          aria-labelledby="profile-error-summary-title"
          className="rounded-lg border-2 border-danger bg-danger-soft p-4 outline-none focus-visible:outline-3 focus-visible:outline-focus"
        >
          <h2 id="profile-error-summary-title" className="text-lg font-bold text-danger">
            {state.message ?? "Please fix the highlighted fields."}
          </h2>
          {invalidFields.length > 0 ? (
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {invalidFields.map((field) => (
                <li key={field}>
                  <a href={`#${fieldAnchor(field)}`} className="font-semibold text-danger">
                    {FIELD_LABELS[field]}: {errors[field]?.[0]}
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {/* Always rendered, so screen readers announce the message when it appears (and on every save). */}
      <div role="status">
        {state.status === "success" ? (
          <p key={state.savedAt} className="rounded-lg border border-success bg-success-soft p-4 font-semibold text-success">
            {state.message}
          </p>
        ) : null}
      </div>

      <p id="profile-required-note" className="text-sm text-ink-muted">
        Fields marked <span aria-hidden="true">*</span>
        <span className="sr-only">with an asterisk</span> are required.
      </p>

      <Field
        id="bio"
        label="Bio"
        hint={`A few words about what you like to build. Up to ${PROFILE_LIMITS.bioMaxLength} characters.`}
        error={errors.bio}
      >
        {(p) => (
          <Textarea name="bio" rows={4} defaultValue={values.bio} maxLength={PROFILE_LIMITS.bioMaxLength} {...p} />
        )}
      </Field>

      <fieldset
        className="space-y-3"
        aria-describedby={["skills-hint", skillErrorId].filter(Boolean).join(" ")}
        aria-invalid={errors.skills ? true : undefined}
      >
        <legend className="text-sm font-semibold text-ink">
          Skills
          <span className="text-danger" aria-hidden="true">
            {" "}
            *
          </span>
        </legend>
        <p id="skills-hint" className="text-sm text-ink-muted">
          Choose {PROFILE_LIMITS.skillsMin} to {PROFILE_LIMITS.skillsMax}.
        </p>
        {/* Two columns on phones (down to 320px), three from sm; each row stays a 44px target. */}
        <div className="grid grid-cols-2 gap-x-3 sm:grid-cols-3 sm:gap-x-4">
          {SKILLS.map((skill) => (
            <label key={skill} htmlFor={`skill-${skill}`} className="flex min-h-11 min-w-0 items-center gap-2 [overflow-wrap:anywhere]">
              <input
                id={`skill-${skill}`}
                type="checkbox"
                name="skills"
                value={skill}
                defaultChecked={values.skills.includes(skill)}
                className="h-5 w-5 shrink-0 accent-accent"
              />
              {SKILL_LABELS[skill]}
            </label>
          ))}
        </div>
        {errors.skills ? (
          <ul id="skills-error" className="text-sm font-medium text-danger">
            {errors.skills.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        ) : null}
      </fieldset>

      <Field id="experienceLevel" label="Experience level" error={errors.experienceLevel} required>
        {(p) => (
          <Select name="experienceLevel" defaultValue={values.experienceLevel} required {...p}>
            <option value="">Choose your experience level</option>
            {EXPERIENCE_LEVELS.map((level) => (
              <option key={level} value={level}>
                {EXPERIENCE_LEVEL_LABELS[level]}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <Field
        id="timezone"
        label="Time zone"
        hint="Teammates use this to plan the weekend."
        error={errors.timezone}
        required
      >
        {(p) => (
          <Select name="timezone" defaultValue={values.timezone} required {...p}>
            <option value="">Choose your time zone</option>
            {timeZones.map((zone) => (
              <option key={zone} value={zone}>
                {zone.replaceAll("_", " ")}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <Field id="availability" label="Weekend availability" error={errors.availability} required>
        {(p) => (
          <Select name="availability" defaultValue={values.availability} required {...p}>
            <option value="">Choose your availability</option>
            {AVAILABILITIES.map((availability) => (
              <option key={availability} value={availability}>
                {AVAILABILITY_LABELS[availability]}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <SubmitButton pendingLabel="Saving…" className="w-full sm:w-auto">
        {submitLabel}
      </SubmitButton>
    </form>
  );
}
