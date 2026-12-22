/**
 * Browse filters (feature 5): parse untrusted query-string values into a safe,
 * typed shape. Never throws: an invalid value is dropped (or page falls back to 1).
 */
import { z } from "zod";
import { FILTER_VALUE_MAX, IDEA_LIMITS, IDEAS_MAX_PAGE } from "@/config/ideas";
import { parseIsoDate } from "@/lib/dates";
import { STACK_TAG_PATTERN } from "@/lib/ideas-schema";

export type IdeaFilters = {
  /** Lower-cased stack tag, exact match. */
  skill: string | null;
  /** Role name fragment, case-insensitive "contains" on open slots. */
  role: string | null;
  /** "YYYY-MM-DD" inclusive bounds on weekendDate. */
  from: string | null;
  to: string | null;
  /** 1-based; the query clamps it to the last page. */
  page: number;
};

export type RawSearchParams = Record<string, string | string[] | undefined>;

export const EMPTY_FILTERS: IdeaFilters = { skill: null, role: null, from: null, to: null, page: 1 };

/** First value of a repeated param, trimmed; null when missing, empty or absurdly long. */
const rawValue = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((value) => (Array.isArray(value) ? value[0] : value))
  .transform((value) => {
    const trimmed = value?.trim() ?? "";
    return trimmed === "" || trimmed.length > FILTER_VALUE_MAX ? null : trimmed;
  })
  .catch(null);

const skillSchema = rawValue.transform((value) => {
  const tag = value?.toLowerCase().replace(/\s+/g, " ") ?? null;
  return tag && tag.length <= IDEA_LIMITS.stackTagMax && STACK_TAG_PATTERN.test(tag) ? tag : null;
});

const roleSchema = rawValue.transform((value) =>
  value && value.length <= IDEA_LIMITS.roleNameMax ? value.replace(/\s+/g, " ") : null,
);

const dateSchema = rawValue.transform((value) => (value && parseIsoDate(value) ? value : null));

const pageSchema = rawValue.transform((value) => {
  if (!value || !/^\d{1,6}$/.test(value)) return 1;
  const page = Number(value);
  return page >= 1 && page <= IDEAS_MAX_PAGE ? page : 1;
});

export function parseIdeaFilters(params: RawSearchParams): IdeaFilters {
  const from = dateSchema.parse(params.from);
  const to = dateSchema.parse(params.to);
  // An inverted range is almost always a slip: swap instead of showing nothing.
  const [lo, hi] = from && to && from > to ? [to, from] : [from, to];
  return {
    skill: skillSchema.parse(params.skill),
    role: roleSchema.parse(params.role),
    from: lo,
    to: hi,
    page: pageSchema.parse(params.page),
  };
}

export function hasActiveFilters(filters: IdeaFilters): boolean {
  return Boolean(filters.skill || filters.role || filters.from || filters.to);
}

/** Query string ("" or "?skill=…") for the filters and a page; page 1 is omitted. */
export function ideasHref(filters: IdeaFilters, page = 1): string {
  const entries: Array<[string, string]> = [];
  if (filters.skill) entries.push(["skill", filters.skill]);
  if (filters.role) entries.push(["role", filters.role]);
  if (filters.from) entries.push(["from", filters.from]);
  if (filters.to) entries.push(["to", filters.to]);
  if (page > 1) entries.push(["page", String(page)]);
  const query = new URLSearchParams(entries).toString();
  return query ? `/ideas?${query}` : "/ideas";
}
