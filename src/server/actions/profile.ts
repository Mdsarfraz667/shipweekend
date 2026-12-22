"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { safeCallbackUrl } from "@/lib/safe-redirect";
import { requireUser } from "@/server/auth/session";
import { getDeps } from "@/server/deps";
import { updateProfile } from "@/server/services/profile";

export type ProfileFormValues = {
  bio: string;
  skills: string[];
  experienceLevel: string;
  timezone: string;
  availability: string;
};

export type ProfileFormState = {
  status: "idle" | "error" | "success";
  message?: string;
  fieldErrors?: Record<string, string[]>;
  /** Submitted values, so the form keeps them after React resets it. */
  values?: ProfileFormValues;
  /** Changes on every save so the client can re-announce the success message. */
  savedAt?: number;
};

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

/** Reads only the profile fields. Anything else in the form (an "id", "userId", …) is never read. */
function readProfileForm(formData: FormData): ProfileFormValues {
  return {
    bio: text(formData, "bio"),
    skills: formData.getAll("skills").filter((v): v is string => typeof v === "string"),
    experienceLevel: text(formData, "experienceLevel"),
    timezone: text(formData, "timezone"),
    availability: text(formData, "availability"),
  };
}

/** Where onboarding continues: the original callbackUrl if it was a real page, else the public profile. */
function onboardingDestination(rawNext: FormDataEntryValue | null, username: string | null): string {
  const next = safeCallbackUrl(rawNext, "/");
  if (next !== "/" && !next.startsWith("/onboarding")) return next;
  return username ? `/u/${encodeURIComponent(username)}` : "/settings/profile";
}

/**
 * Thin action (docs/PLAN.md §1): session → service → form state.
 * The user id always comes from the session, never from the form.
 */
export async function saveProfile(_prev: ProfileFormState, formData: FormData): Promise<ProfileFormState> {
  const user = await requireUser();
  const values = readProfileForm(formData);
  const result = await updateProfile(user.id, values, getDeps());

  if (!result.ok) {
    return {
      status: "error",
      message: result.error.message,
      fieldErrors: result.error.fieldErrors,
      values,
    };
  }

  const { username } = result.data;
  revalidatePath("/settings/profile");
  if (username) revalidatePath(`/u/${username}`);

  if (formData.get("intent") === "onboarding") {
    redirect(onboardingDestination(formData.get("next"), username));
  }

  return {
    status: "success",
    message: "Your profile has been saved.",
    values: {
      bio: result.data.bio ?? "",
      skills: result.data.skills,
      experienceLevel: result.data.experienceLevel,
      timezone: result.data.timezone,
      availability: result.data.availability,
    },
    savedAt: Date.now(),
  };
}
