import type { ProfileFormValues } from "@/server/actions/profile";
import type { EditableProfile } from "@/server/queries/profile";

/** Stored profile → initial form values (empty strings for unset selects). */
export function toFormValues(profile: EditableProfile): ProfileFormValues {
  return {
    bio: profile.bio ?? "",
    skills: profile.skills,
    experienceLevel: profile.experienceLevel ?? "",
    timezone: profile.timezone ?? "",
    availability: profile.availability ?? "",
  };
}
