import { describe, expect, it } from "vitest";
import { addUtcDays, isSaturday, isWeekendOver, nextSaturday, parseIsoDate, startOfUtcDay, toIsoDate, weekendEnd } from "@/lib/dates";

const d = (iso: string) => new Date(iso);

describe("nextSaturday", () => {
  it.each([
    ["2026-01-05T09:00:00Z", "2026-01-10"], // Monday
    ["2026-01-09T23:59:59Z", "2026-01-10"], // Friday late UTC
    ["2026-01-10T00:00:00Z", "2026-01-17"], // Saturday → next week
    ["2026-01-11T12:00:00Z", "2026-01-17"], // Sunday
    ["2026-12-28T00:00:00Z", "2027-01-02"], // across a year
    // F-18 "Move to the next weekend" uses this function: week edges and year end.
    ["2026-01-10T23:59:59.999Z", "2026-01-17"], // last millisecond of a Saturday
    ["2026-01-11T23:59:59.999Z", "2026-01-17"], // last millisecond of a Sunday
    ["2026-01-12T00:00:00.000Z", "2026-01-17"], // Monday 00:00, the moment a weekend ends
    ["2026-12-26T12:00:00Z", "2027-01-02"], // the last Saturday of a year
    ["2026-12-31T23:59:59.999Z", "2027-01-02"], // the last millisecond of a year
    ["2027-01-01T00:00:00Z", "2027-01-02"], // the first moment of a year
  ])("%s → %s", (from, expected) => {
    const result = nextSaturday(d(from));
    expect(toIsoDate(result)).toBe(expected);
    expect(isSaturday(result)).toBe(true);
    expect(result.getUTCHours()).toBe(0);
  });
});

describe("other helpers", () => {
  it("startOfUtcDay and addUtcDays", () => {
    expect(startOfUtcDay(d("2026-03-04T18:30:00Z")).toISOString()).toBe("2026-03-04T00:00:00.000Z");
    expect(toIsoDate(addUtcDays(d("2026-02-28T00:00:00Z"), 1))).toBe("2026-03-01");
  });
  it("weekendEnd is the Monday after", () => {
    expect(weekendEnd(d("2026-01-10T00:00:00Z")).toISOString()).toBe("2026-01-12T00:00:00.000Z");
  });
  it("isWeekendOver turns true exactly at Monday 00:00 UTC", () => {
    const saturday = d("2026-01-10T00:00:00Z");
    expect(isWeekendOver(saturday, d("2026-01-11T23:59:59.999Z"))).toBe(false);
    expect(isWeekendOver(saturday, d("2026-01-12T00:00:00Z"))).toBe(true);
  });
  it("parseIsoDate accepts real dates only", () => {
    expect(parseIsoDate("2026-01-10")?.toISOString()).toBe("2026-01-10T00:00:00.000Z");
    expect(parseIsoDate("2026-02-30")).toBeNull();
    expect(parseIsoDate("10/01/2026")).toBeNull();
    expect(parseIsoDate("")).toBeNull();
  });
});
