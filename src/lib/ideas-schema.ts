/**
 * Validation for posting and editing an idea (feature 4). Pure: the clock is a
 * parameter, so the same rules run in the service and in unit tests.
 */
import { z } from "zod";
import { IDEA_LIMITS } from "@/config/ideas";
import { addUtcDays, isSaturday, parseIsoDate, startOfUtcDay } from "@/lib/dates";

/** Letters, digits and a few symbols common in tech names: "next.js", "c++", "c#", "react native". */
export const STACK_TAG_PATTERN = /^[a-z0-9][a-z0-9 +#.\-]*$/;

/** Trim, lower-case, drop empties and duplicates (keeps first-seen order). */
export function normaliseStack(tags: readonly string[]): string[] {
  const cleaned = tags.map((tag) => tag.trim().toLowerCase().replace(/\s+/g, " ")).filter(Boolean);
  return [...new Set(cleaned)];
}

const stackSchema = z
  .array(z.string({ error: "Each technology must be text." }), { error: "Add at least one technology." })
  .max(50, { error: "Too many technologies." })
  .transform(normaliseStack)
  .pipe(
    z
      .array(
        z
          .string()
          .max(IDEA_LIMITS.stackTagMax, { error: `Each technology must be at most ${IDEA_LIMITS.stackTagMax} characters.` })
          .regex(STACK_TAG_PATTERN, {
            error: "Technologies may use letters, numbers, spaces and + # . - only.",
          }),
      )
      .min(IDEA_LIMITS.stackMin, { error: "Add at least one technology." })
      .max(IDEA_LIMITS.stackMax, { error: `Add at most ${IDEA_LIMITS.stackMax} technologies.` }),
  );

/** One role row. An empty name means "no role here" (an unused form row, or a removed slot). */
const roleRowSchema = z.object({
  id: z.string().max(64).optional(),
  name: z
    .string({ error: "Role name must be text." })
    .trim()
    .refine((name) => name === "" || name.length >= IDEA_LIMITS.roleNameMin, {
      error: `Role name must be at least ${IDEA_LIMITS.roleNameMin} characters.`,
    })
    .refine((name) => name.length <= IDEA_LIMITS.roleNameMax, {
      error: `Role name must be at most ${IDEA_LIMITS.roleNameMax} characters.`,
    }),
});

export type RoleInput = { id?: string; name: string };

const rolesSchema = z
  .array(roleRowSchema, { error: "Add at least one role." })
  .max(IDEA_LIMITS.rolesMax, { error: `Add at most ${IDEA_LIMITS.rolesMax} roles.` })
  .superRefine((rows, ctx) => {
    const named = rows.filter((row) => row.name !== "");
    if (named.length < IDEA_LIMITS.rolesMin) {
      ctx.addIssue({ code: "custom", message: "Add at least one open role." });
    }
    if (named.length > IDEA_LIMITS.rolesMax) {
      ctx.addIssue({ code: "custom", message: `Add at most ${IDEA_LIMITS.rolesMax} roles.` });
    }
    const seen = new Set<string>();
    rows.forEach((row, index) => {
      if (row.name === "") return;
      const key = row.name.toLowerCase();
      if (seen.has(key)) {
        ctx.addIssue({ code: "custom", path: [index, "name"], message: "Each role needs a different name." });
      }
      seen.add(key);
    });
  })
  .transform((rows): RoleInput[] =>
    rows.filter((row) => row.name !== "").map((row) => (row.id ? { id: row.id, name: row.name } : { name: row.name })),
  );

function weekendDateSchema(now: Date) {
  const today = startOfUtcDay(now);
  const latest = addUtcDays(today, IDEA_LIMITS.maxDaysAhead);
  return z
    .string({ error: "Choose a weekend." })
    .trim()
    .transform((value, ctx) => {
      const date = parseIsoDate(value);
      if (!date) {
        ctx.addIssue({ code: "custom", message: "Choose a valid date." });
        return z.NEVER;
      }
      return date;
    })
    .refine(isSaturday, { error: "The weekend must start on a Saturday." })
    .refine((date) => date.getTime() > today.getTime(), { error: "Choose a Saturday in the future." })
    .refine((date) => date.getTime() <= latest.getTime(), {
      error: "Choose a Saturday within the next six months.",
    });
}

/** The idea schema for a given "now". Output: cleaned values, weekendDate as a UTC midnight Date. */
export function ideaInputSchema(now: Date) {
  return z.object({
    title: z
      .string({ error: "Add a title." })
      .trim()
      .min(IDEA_LIMITS.titleMin, { error: `Title must be at least ${IDEA_LIMITS.titleMin} characters.` })
      .max(IDEA_LIMITS.titleMax, { error: `Title must be at most ${IDEA_LIMITS.titleMax} characters.` }),
    problem: z
      .string({ error: "Describe the problem." })
      .trim()
      .min(IDEA_LIMITS.problemMin, { error: `Problem must be at least ${IDEA_LIMITS.problemMin} characters.` })
      .max(IDEA_LIMITS.problemMax, { error: `Problem must be at most ${IDEA_LIMITS.problemMax} characters.` }),
    stack: stackSchema,
    weekendDate: weekendDateSchema(now),
    roles: rolesSchema,
  });
}

/** What a caller sends (form or test). Everything is validated; nothing is trusted. */
export type IdeaInput = {
  title: string;
  problem: string;
  stack: string[];
  /** "YYYY-MM-DD", a Saturday. */
  weekendDate: string;
  roles: RoleInput[];
};

export type ParsedIdeaInput = z.output<ReturnType<typeof ideaInputSchema>>;
