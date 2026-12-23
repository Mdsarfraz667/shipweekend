import { describe, expect, it } from "vitest";
import { SEARCH_MAX_LENGTH, SEARCH_MAX_WORDS } from "@/config/ideas";
import { EMPTY_FILTERS, hasActiveFilters, hasNonSearchFilters, ideasHref, parseIdeaFilters, searchWords } from "@/lib/ideas-filters";

describe("parseIdeaFilters", () => {
  it("returns the defaults for an empty query", () => {
    expect(parseIdeaFilters({})).toEqual(EMPTY_FILTERS);
  });

  it("parses valid values (skill lower-cased, values trimmed)", () => {
    expect(
      parseIdeaFilters({ skill: " TypeScript ", role: " Backend ", from: "2026-01-10", to: "2026-02-07", page: "3" }),
    ).toEqual({ q: null, skill: "typescript", role: "Backend", from: "2026-01-10", to: "2026-02-07", page: 3 });
  });

  it.each(["abc", "0", "-1", "1.5", "1e3", "", "99999999", "10001"])("page=%j falls back to 1", (page) => {
    expect(parseIdeaFilters({ page }).page).toBe(1);
  });

  it.each(["2026-13-01", "2026-02-30", "yesterday", "2026-1-1", "2026-01-10T00:00:00Z"])("drops bad date %j", (value) => {
    expect(parseIdeaFilters({ from: value, to: value })).toMatchObject({ from: null, to: null });
  });

  it("swaps an inverted date range", () => {
    expect(parseIdeaFilters({ from: "2026-03-07", to: "2026-01-10" })).toMatchObject({
      from: "2026-01-10",
      to: "2026-03-07",
    });
  });

  it("ignores absurdly long values", () => {
    const long = "a".repeat(5000);
    expect(parseIdeaFilters({ skill: long, role: long, from: long, to: long, page: long })).toEqual(EMPTY_FILTERS);
  });

  it("drops a skill longer than a tag or with odd characters", () => {
    expect(parseIdeaFilters({ skill: "x".repeat(31) }).skill).toBeNull();
    expect(parseIdeaFilters({ skill: "<script>" }).skill).toBeNull();
    expect(parseIdeaFilters({ skill: "c++" }).skill).toBe("c++");
  });

  it("drops a role longer than a role name", () => {
    expect(parseIdeaFilters({ role: "r".repeat(41) }).role).toBeNull();
  });

  it("uses the first value of a repeated param", () => {
    expect(parseIdeaFilters({ skill: ["go", "rust"], page: ["2", "5"] })).toMatchObject({ skill: "go", page: 2 });
  });
});

describe("parseIdeaFilters — search text q (F-15)", () => {
  const q = (value: string | string[] | undefined) => parseIdeaFilters({ q: value }).q;

  it("is null when missing, empty or only whitespace", () => {
    expect(q(undefined)).toBeNull();
    expect(q("")).toBeNull();
    expect(q(" \t\n ")).toBeNull();
  });

  it("trims and collapses whitespace, keeping the case as typed", () => {
    expect(q("  Discord \t  BOT\n")).toBe("Discord BOT");
  });

  it("cuts long input to the maximum length instead of rejecting it", () => {
    const long = "a".repeat(5000);
    expect(q(long)).toBe("a".repeat(SEARCH_MAX_LENGTH));
    expect(q(`${"b".repeat(SEARCH_MAX_LENGTH - 2)} xyz`)).toBe(`${"b".repeat(SEARCH_MAX_LENGTH - 2)} x`);
  });

  it("does not leave a trailing space where the cut falls on a space", () => {
    expect(q(`${"c".repeat(SEARCH_MAX_LENGTH - 1)} tail`)).toBe("c".repeat(SEARCH_MAX_LENGTH - 1));
  });

  it(`keeps at most ${SEARCH_MAX_WORDS} words and ignores the rest`, () => {
    expect(q("one two three four five six seven")).toBe("one two three four five");
    expect(searchWords(q("one two three four five six seven"))).toHaveLength(SEARCH_MAX_WORDS);
  });

  it("keeps LIKE wildcard characters and backslashes as plain text", () => {
    expect(q("100% a_b c\\d")).toBe("100% a_b c\\d");
    expect(searchWords(q("100% a_b c\\d"))).toEqual(["100%", "a_b", "c\\d"]);
  });

  it("uses the first value of a repeated param and never throws on odd input", () => {
    expect(q(["first", "second"])).toBe("first");
    expect(parseIdeaFilters({ q: 42 as unknown as string }).q).toBeNull();
  });

  it("splits into words; no search gives no words", () => {
    expect(searchWords(null)).toEqual([]);
    expect(searchWords("invoice bot")).toEqual(["invoice", "bot"]);
  });
});

describe("hasActiveFilters / ideasHref", () => {
  it("counts the search as a filter for clear-all, but not as a skill/role/date filter", () => {
    expect(hasActiveFilters({ ...EMPTY_FILTERS, q: "invoice" })).toBe(true);
    expect(hasNonSearchFilters({ ...EMPTY_FILTERS, q: "invoice" })).toBe(false);
    expect(hasNonSearchFilters({ ...EMPTY_FILTERS, q: "invoice", to: "2026-01-31" })).toBe(true);
  });

  it("keeps q in every link, first, and drops it when cleared", () => {
    const f = { ...EMPTY_FILTERS, q: "discord bot", skill: "go" };
    expect(ideasHref(f, 3)).toBe("/ideas?q=discord+bot&skill=go&page=3");
    expect(ideasHref({ ...f, q: null })).toBe("/ideas?skill=go");
  });

  it("detects active filters (page alone is not a filter)", () => {
    expect(hasActiveFilters({ ...EMPTY_FILTERS, page: 4 })).toBe(false);
    expect(hasActiveFilters({ ...EMPTY_FILTERS, role: "qa" })).toBe(true);
  });

  it("builds shareable URLs and omits page 1", () => {
    const f = { ...EMPTY_FILTERS, skill: "c++", role: "Front end" };
    expect(ideasHref(EMPTY_FILTERS)).toBe("/ideas");
    expect(ideasHref(f)).toBe("/ideas?skill=c%2B%2B&role=Front+end");
    expect(ideasHref(f, 2)).toBe("/ideas?skill=c%2B%2B&role=Front+end&page=2");
  });

  it("round-trips through parseIdeaFilters", () => {
    const f = { q: "invoice 100% c_d", skill: "next.js", role: "QA", from: "2026-01-10", to: "2026-01-31", page: 2 };
    const params = Object.fromEntries(new URL(ideasHref(f, 2), "http://x").searchParams);
    expect(parseIdeaFilters(params)).toEqual(f);
  });
});
