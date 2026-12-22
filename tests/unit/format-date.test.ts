import { describe, expect, it } from "vitest";
import { formatDate, formatTimestamp, formatWeekendDate } from "@/lib/format-date";

describe("format-date", () => {
  it("formats a weekend date as 'Sat 26 Dec 2026'", () => {
    expect(formatWeekendDate(new Date("2026-12-26T00:00:00.000Z"))).toBe("Sat 26 Dec 2026");
    expect(formatWeekendDate("2026-01-10")).toBe("Sat 10 Jan 2026");
  });

  it("formats a plain date as '22 Dec 2026' without a leading zero", () => {
    expect(formatDate(new Date("2026-12-22T20:36:00.000Z"))).toBe("22 Dec 2026");
    expect(formatDate(new Date("2026-03-04T00:00:00.000Z"))).toBe("4 Mar 2026");
  });

  it("formats a timestamp as '22 Dec 2026, 20:36 UTC' with a 24-hour, zero-padded clock", () => {
    expect(formatTimestamp(new Date("2026-12-22T20:36:59.000Z"))).toBe("22 Dec 2026, 20:36 UTC");
    expect(formatTimestamp(new Date("2026-01-05T03:07:00.000Z"))).toBe("5 Jan 2026, 03:07 UTC");
  });

  it("always uses UTC: an offset that crosses midnight lands on the UTC day", () => {
    const date = new Date("2026-12-27T01:30:00+02:00"); // 23:30 UTC on Sat 26 Dec
    expect(formatWeekendDate(date)).toBe("Sat 26 Dec 2026");
    expect(formatTimestamp(date)).toBe("26 Dec 2026, 23:30 UTC");
  });
});
