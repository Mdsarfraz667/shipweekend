/** Pure helpers between the idea form (FormData) and the service input. */
import { IDEA_LIMITS, WEEKEND_CHOICES } from "@/config/ideas";
import { addUtcDays, nextSaturday, toIsoDate } from "@/lib/dates";
import type { IdeaInput } from "@/lib/ideas-schema";

/** Field names used by the idea form. Role rows repeat `roleId` + `roleName` in order. */
export const IDEA_FORM_FIELDS = {
  title: "title",
  problem: "problem",
  stack: "stack",
  weekendDate: "weekendDate",
  roleId: "roleId",
  roleName: "roleName",
} as const;

function text(value: FormDataEntryValue | null): string {
  return typeof value === "string" ? value : "";
}

/** "TypeScript, Postgres ,  next.js" → ["TypeScript", "Postgres", "next.js"] (cleaning happens in the schema). */
export function splitStack(value: string): string[] {
  return value.split(",").map((tag) => tag.trim()).filter(Boolean);
}

/**
 * Reads the idea form. Role rows are paired by position; at most `rolesMax + 1` rows are
 * read so a hand-crafted request with many rows still fails validation ("at most 3") cheaply.
 */
export function formDataToIdeaInput(formData: FormData): IdeaInput {
  const names = formData.getAll(IDEA_FORM_FIELDS.roleName).slice(0, IDEA_LIMITS.rolesMax + 1);
  const ids = formData.getAll(IDEA_FORM_FIELDS.roleId);
  return {
    title: text(formData.get(IDEA_FORM_FIELDS.title)),
    problem: text(formData.get(IDEA_FORM_FIELDS.problem)),
    stack: splitStack(text(formData.get(IDEA_FORM_FIELDS.stack))),
    weekendDate: text(formData.get(IDEA_FORM_FIELDS.weekendDate)),
    roles: names.map((name, index) => {
      const id = text(ids[index] ?? null);
      return id ? { id, name: text(name) } : { name: text(name) };
    }),
  };
}

/** The next `count` Saturdays strictly after today (UTC), as "YYYY-MM-DD". */
export function upcomingSaturdays(now: Date, count: number = WEEKEND_CHOICES): string[] {
  const first = nextSaturday(now);
  return Array.from({ length: count }, (_, i) => toIsoDate(addUtcDays(first, i * 7)));
}

/** "2026-01-10" → "Sat 10 Jan 2026" (UTC, fixed English format so server and client agree). */
export function formatWeekend(isoOrDate: string | Date): string {
  const date = typeof isoOrDate === "string" ? new Date(`${isoOrDate}T00:00:00.000Z`) : isoOrDate;
  return `${WEEKDAYS[date.getUTCDay()]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
