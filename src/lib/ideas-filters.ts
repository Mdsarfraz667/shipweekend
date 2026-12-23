/**
 * Browse filters (feature 5): parse untrusted query-string values into a safe,
 * typed shape. Never throws: an invalid value is dropped (or page falls back to 1).
 */
import { z } from "zod";
import { FILTER_VALUE_MAX, IDEA_LIMITS, IDEAS_MAX_PAGE, SEARCH_MAX_LENGTH, SEARCH_MAX_WORDS } from "@/config/ideas";
import { parseIsoDate } from "@/lib/dates";
import { STACK_TAG_PATTERN } from "@/lib/ideas-schema";

export type IdeaFilters = {
  /**
   * Free-text search (F-15): whitespace collapsed, at most SEARCH_MAX_LENGTH characters
   * and SEARCH_MAX_WORDS words (single spaces between them). Every word must match the
   * title, the problem or a stack tag. Kept as typed: `%`, `_` and `\` are plain text.
   */
  q: string | null;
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

export const EMPTY_FILTERS: IdeaFilters = { q: null, skill: null, role: null, from: null, to: null, page: 1 };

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

/**
 * Search text: unlike the other filters, an over-long value is cut, not dropped, and
 * extra words are ignored, so a pasted sentence still searches for its first words.
 */
const searchSchema = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((value) => (Array.isArray(value) ? value[0] : value) ?? "")
  .transform((value) => {
    const words = value.replace(/\s+/g, " ").trim().slice(0, SEARCH_MAX_LENGTH).trim().split(" ");
    const kept = words.filter(Boolean).slice(0, SEARCH_MAX_WORDS).join(" ");
    return kept === "" ? null : kept;
  })
  .catch(null);

/** The words of a parsed search, in order; [] when there is no search. */
export function searchWords(q: string | null): string[] {
  return q ? q.split(" ").filter(Boolean) : [];
}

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
    q: searchSchema.parse(params.q),
    skill: skillSchema.parse(params.skill),
    role: roleSchema.parse(params.role),
    from: lo,
    to: hi,
    page: pageSchema.parse(params.page),
  };
}

/** Any filter or search is set (page alone is not a filter). */
export function hasActiveFilters(filters: IdeaFilters): boolean {
  return Boolean(filters.q) || hasNonSearchFilters(filters);
}

/** A skill, role or date filter is set (the search text does not count). */
export function hasNonSearchFilters(filters: IdeaFilters): boolean {
  return Boolean(filters.skill || filters.role || filters.from || filters.to);
}

/** Query string ("" or "?q=…&skill=…") for the search, the filters and a page; page 1 is omitted. */
export function ideasHref(filters: IdeaFilters, page = 1): string {
  const entries: Array<[string, string]> = [];
  if (filters.q) entries.push(["q", filters.q]);
  if (filters.skill) entries.push(["skill", filters.skill]);
  if (filters.role) entries.push(["role", filters.role]);
  if (filters.from) entries.push(["from", filters.from]);
  if (filters.to) entries.push(["to", filters.to]);
  if (page > 1) entries.push(["page", String(page)]);
  const query = new URLSearchParams(entries).toString();
  return query ? `/ideas?${query}` : "/ideas";
}
