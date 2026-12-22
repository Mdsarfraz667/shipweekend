import { describe, expect, it } from "vitest";
import { EMPTY_FILTERS, hasActiveFilters, ideasHref, parseIdeaFilters } from "@/lib/ideas-filters";

describe("parseIdeaFilters", () => {
  it("returns the defaults for an empty query", () => {
    expect(parseIdeaFilters({})).toEqual(EMPTY_FILTERS);
  });

  it("parses valid values (skill lower-cased, values trimmed)", () => {
    expect(
      parseIdeaFilters({ skill: " TypeScript ", role: " Backend ", from: "2026-01-10", to: "2026-02-07", page: "3" }),
    ).toEqual({ skill: "typescript", role: "Backend", from: "2026-01-10", to: "2026-02-07", page: 3 });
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

describe("hasActiveFilters / ideasHref", () => {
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
    const f = { skill: "next.js", role: "QA", from: "2026-01-10", to: "2026-01-31", page: 2 };
    const params = Object.fromEntries(new URL(ideasHref(f, 2), "http://x").searchParams);
    expect(parseIdeaFilters(params)).toEqual(f);
  });
});
