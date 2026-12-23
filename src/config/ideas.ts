/** Limits for ideas (feature 4) and browsing (feature 5). */
export const IDEA_LIMITS = {
  titleMin: 5,
  titleMax: 80,
  problemMin: 20,
  problemMax: 1000,
  stackMin: 1,
  stackMax: 8,
  stackTagMax: 30,
  /** The owner takes one of the four team places, so at most three open roles. */
  rolesMin: 1,
  rolesMax: 3,
  roleNameMin: 2,
  roleNameMax: 40,
  /** "At most ~6 months ahead": weekend date must be within this many days of today (UTC). */
  maxDaysAhead: 183,
} as const;

/** Maximum team size, owner included (docs/PLAN.md §6). */
export const TEAM_MAX_MEMBERS = 4;

/** Ideas per page on /ideas. */
export const IDEAS_PAGE_SIZE = 12;

/** Highest page number accepted from the URL; anything above falls back to page 1. */
export const IDEAS_MAX_PAGE = 10_000;

/** Characters of the problem statement shown on a browse card. */
export const IDEA_EXCERPT_LENGTH = 160;

/** Query-string values longer than this are ignored instead of parsed. */
export const FILTER_VALUE_MAX = 100;

/** Number of upcoming Saturdays offered in the weekend picker. */
export const WEEKEND_CHOICES = 26;

/** Browse search (`q`, F-15): longer input is cut to this many characters, not rejected. */
export const SEARCH_MAX_LENGTH = 80;

/** Browse search: only the first this-many words are used; the rest are ignored. */
export const SEARCH_MAX_WORDS = 5;
