import "server-only";
import { z } from "zod";
import {
  AVAILABILITIES,
  EXPERIENCE_LEVELS,
  PROFILE_LIMITS,
  isSkill,
  isValidTimeZone,
  type Skill,
} from "@/config/profile";
import type { Availability, ExperienceLevel } from "@/generated/prisma/enums";
import { db } from "@/server/db";
import type { Deps } from "@/server/deps";
import { err, fromZodError, ok, type Result } from "@/server/result";

/** Upper bound on raw items before normalising, so a huge payload is rejected cheaply. */
const MAX_RAW_SKILL_ITEMS = 100;
const MAX_RAW_SKILL_LENGTH = 50;

function normaliseSkills(raw: string[]): string[] {
  const lowered = raw.map((skill) => skill.trim().toLowerCase()).filter((skill) => skill.length > 0);
  return [...new Set(lowered)];
}

/**
 * Profile input. There is deliberately no user id, username or any other
 * identity field: the service always writes the actor's own row. Unknown keys
 * are stripped by z.object (Zod's default), so smuggled fields never reach Prisma.
 */
export const profileInputSchema = z.object({
  bio: z
    .string({ error: "Bio must be text." })
    .trim()
    .max(PROFILE_LIMITS.bioMaxLength, {
      error: `Bio must be at most ${PROFILE_LIMITS.bioMaxLength} characters.`,
    })
    .optional()
    .transform((bio) => (bio && bio.length > 0 ? bio : null)),
  skills: z
    .array(z.string().max(MAX_RAW_SKILL_LENGTH, { error: "Unknown skill." }), { error: "Choose your skills." })
    .max(MAX_RAW_SKILL_ITEMS, { error: `Choose at most ${PROFILE_LIMITS.skillsMax} skills.` })
    .transform(normaliseSkills)
    .superRefine((skills, ctx) => {
      const unknown = skills.filter((skill) => !isSkill(skill));
      if (unknown.length > 0) {
        ctx.addIssue({ code: "custom", message: `Unknown skill: ${unknown.join(", ")}.` });
        return;
      }
      if (skills.length < PROFILE_LIMITS.skillsMin) {
        ctx.addIssue({ code: "custom", message: "Choose at least one skill." });
      }
      if (skills.length > PROFILE_LIMITS.skillsMax) {
        ctx.addIssue({ code: "custom", message: `Choose at most ${PROFILE_LIMITS.skillsMax} skills.` });
      }
    })
    .transform((skills) => skills as Skill[]),
  experienceLevel: z.enum(EXPERIENCE_LEVELS, { error: "Choose your experience level." }),
  timezone: z
    .string({ error: "Choose your time zone." })
    .trim()
    .refine(isValidTimeZone, { error: "Choose a valid time zone, for example Europe/Berlin." }),
  availability: z.enum(AVAILABILITIES, { error: "Choose your availability." }),
});

/** What callers may pass in (unknown extra keys are allowed by the type and ignored). */
export type ProfileInput = z.input<typeof profileInputSchema>;

export type SavedProfile = {
  username: string | null;
  bio: string | null;
  skills: string[];
  experienceLevel: ExperienceLevel;
  timezone: string;
  availability: Availability;
  profileCompletedAt: Date;
  /** True when this save completed the profile for the first time. */
  firstCompletion: boolean;
};

/**
 * Validates and saves the actor's own profile. `profileCompletedAt` is set on
 * the first successful save and never changed afterwards.
 */
export async function updateProfile(actorId: string, input: unknown, deps: Deps): Promise<Result<SavedProfile>> {
  const parsed = profileInputSchema.safeParse(input);
  if (!parsed.success) return fromZodError(parsed.error);
  const data = parsed.data;

  // One atomic batch. The second statement only matches while profileCompletedAt is
  // still NULL, so the first-completion time is set exactly once, even under races.
  const [updated, completed] = await db.$transaction([
    db.user.updateMany({
      where: { id: actorId },
      data: {
        bio: data.bio,
        skills: data.skills,
        experienceLevel: data.experienceLevel,
        timezone: data.timezone,
        availability: data.availability,
      },
    }),
    db.user.updateMany({
      where: { id: actorId, profileCompletedAt: null },
      data: { profileCompletedAt: deps.now() },
    }),
  ]);
  if (updated.count === 0) {
    return err("NOT_FOUND", "Your account could not be found. Please sign in again.");
  }

  const saved = await db.user.findUnique({
    where: { id: actorId },
    select: { username: true, bio: true, skills: true, profileCompletedAt: true },
  });
  if (!saved?.profileCompletedAt) {
    return err("NOT_FOUND", "Your account could not be found. Please sign in again.");
  }

  return ok<SavedProfile>({
    username: saved.username,
    bio: saved.bio,
    skills: saved.skills,
    experienceLevel: data.experienceLevel,
    timezone: data.timezone,
    availability: data.availability,
    profileCompletedAt: saved.profileCompletedAt,
    firstCompletion: completed.count === 1,
  });
}
