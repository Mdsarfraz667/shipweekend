import { describe, expect, it } from "vitest";
import { isMissed, rescheduleTarget } from "@/lib/missed-weekend";

// Weekend of Saturday 2026-01-10: it closes at Monday 2026-01-12 00:00 UTC.
const SATURDAY = new Date("2026-01-10T00:00:00.000Z");
const END_MS = Date.parse("2026-01-12T00:00:00.000Z");

const idea = (overrides: Partial<Parameters<typeof isMissed>[0]> = {}) => ({
  status: "OPEN" as const,
  weekendDate: SATURDAY,
  teamStatus: "FORMING" as const,
  ...overrides,
});

describe("isMissed", () => {
  it("is false until the weekend ends and true from Monday 00:00 UTC", () => {
    expect(isMissed(idea(), new Date(END_MS - 1))).toBe(false);
    expect(isMissed(idea(), new Date(END_MS))).toBe(true);
    expect(isMissed(idea(), new Date(END_MS + 1))).toBe(true);
  });

  it("is never true for a closed idea, a started or shipped team, or an idea with no team", () => {
    const after = new Date(END_MS + 1);
    expect(isMissed(idea({ status: "CLOSED" }), after)).toBe(false);
    expect(isMissed(idea({ teamStatus: "STARTED" }), after)).toBe(false);
    expect(isMissed(idea({ teamStatus: "SHIPPED" }), after)).toBe(false);
    expect(isMissed(idea({ teamStatus: null }), after)).toBe(false);
  });
});

describe("rescheduleTarget", () => {
  it.each([
    ["2026-01-12T00:00:00.000Z", "2026-01-17T00:00:00.000Z"], // the Monday the weekend ended
    ["2026-01-16T23:59:59.999Z", "2026-01-17T00:00:00.000Z"], // Friday night
    ["2026-01-17T00:00:00.000Z", "2026-01-24T00:00:00.000Z"], // a Saturday: always a future day
    ["2026-01-18T12:00:00.000Z", "2026-01-24T00:00:00.000Z"], // a Sunday
    ["2026-12-28T09:00:00.000Z", "2027-01-02T00:00:00.000Z"], // across the year end
  ])("now %s → %s", (now, expected) => {
    expect(rescheduleTarget(new Date(now)).toISOString()).toBe(expected);
  });
});
