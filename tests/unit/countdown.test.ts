import { describe, expect, it } from "vitest";
import { demoDeadlineSentence, formatTimeLeft, weekendCountdown } from "@/lib/countdown";

// The weekend of Saturday 2026-01-10: it runs from 2026-01-10T00:00Z to Monday 2026-01-12T00:00Z.
const SATURDAY = new Date("2026-01-10T00:00:00.000Z");
const at = (iso: string) => new Date(iso);
const ms = (date: Date, delta: number) => new Date(date.getTime() + delta);

describe("weekendCountdown — before the weekend", () => {
  it.each([
    ["2026-01-03T00:00:00.000Z", "Starts in 7 days"], // the Saturday before
    ["2026-01-05T09:00:00.000Z", "Starts in 5 days"], // Monday 09:00: 4 days 15 hours, rounded up
    ["2026-01-07T23:59:59.999Z", "Starts in 3 days"], // just over 2 days → 3
    ["2026-01-08T00:00:00.000Z", "Starts in 2 days"], // Thursday 00:00: exactly 2 days
    ["2026-01-08T12:00:00.000Z", "Starts in 2 days"], // Thursday 12:00: 1.5 days → 2
    ["2026-01-08T23:59:59.999Z", "Starts in 2 days"], // a hair over 1 day → 2
  ])("%s → %s", (now, sentence) => {
    expect(weekendCountdown(SATURDAY, at(now))).toEqual({ phase: "before", sentence });
  });

  it.each([
    ["2026-01-09T00:00:00.000Z"], // Friday 00:00: exactly 1 day to go
    ["2026-01-09T12:00:00.000Z"],
    ["2026-01-09T23:00:00.000Z"], // exactly 1 hour to go
  ])("the Friday before (%s) → Starts tomorrow", (now) => {
    expect(weekendCountdown(SATURDAY, at(now))).toEqual({ phase: "before", sentence: "Starts tomorrow" });
  });

  it("in the last hour before Saturday 00:00 UTC it says less than an hour", () => {
    expect(weekendCountdown(SATURDAY, at("2026-01-09T23:00:00.001Z")).sentence).toBe("Starts in less than an hour");
    expect(weekendCountdown(SATURDAY, ms(SATURDAY, -1))).toEqual({ phase: "before", sentence: "Starts in less than an hour" });
  });
});

describe("weekendCountdown — during the weekend", () => {
  it("exactly Saturday 00:00 UTC is in progress with 2 days left", () => {
    expect(weekendCountdown(SATURDAY, SATURDAY)).toEqual({ phase: "during", sentence: "Weekend in progress: 2 days left" });
  });

  it.each([
    ["2026-01-10T00:00:00.001Z", "Weekend in progress: 1 day 23 hours left"], // rounded down
    ["2026-01-10T18:30:00.000Z", "Weekend in progress: 1 day 5 hours left"],
    ["2026-01-11T00:00:00.000Z", "Weekend in progress: 1 day left"], // Sunday 00:00, zero hours dropped
    ["2026-01-11T01:00:00.000Z", "Weekend in progress: 23 hours left"], // zero days dropped
    ["2026-01-11T22:00:00.000Z", "Weekend in progress: 2 hours left"],
    ["2026-01-11T23:00:00.000Z", "Weekend in progress: 1 hour left"], // singular
    ["2026-01-11T23:00:00.001Z", "Weekend in progress: less than an hour left"],
  ])("%s → %s", (now, sentence) => {
    expect(weekendCountdown(SATURDAY, at(now))).toEqual({ phase: "during", sentence });
  });

  it("1 ms before Monday 00:00 UTC there is less than an hour left", () => {
    expect(weekendCountdown(SATURDAY, at("2026-01-11T23:59:59.999Z"))).toEqual({
      phase: "during",
      sentence: "Weekend in progress: less than an hour left",
    });
  });
});

describe("weekendCountdown — after the weekend", () => {
  it.each([
    ["2026-01-12T00:00:00.000Z", "Ended today"], // exactly Monday 00:00 UTC
    ["2026-01-12T23:59:59.999Z", "Ended today"],
    ["2026-01-13T00:00:00.000Z", "Ended yesterday"],
    ["2026-01-13T20:00:00.000Z", "Ended yesterday"],
    ["2026-01-14T00:00:00.000Z", "Ended 2 days ago"],
    ["2026-02-11T08:00:00.000Z", "Ended 30 days ago"],
  ])("%s → %s", (now, sentence) => {
    expect(weekendCountdown(SATURDAY, at(now))).toEqual({ phase: "after", sentence });
  });
});

describe("weekendCountdown — input forms", () => {
  it("uses the UTC calendar day of the weekend date, whatever its time of day", () => {
    expect(weekendCountdown(at("2026-01-10T15:00:00.000Z"), at("2026-01-10T00:00:00.000Z")).phase).toBe("during");
  });

  it("works across a year boundary", () => {
    expect(weekendCountdown(at("2027-01-02T00:00:00.000Z"), at("2026-12-30T12:00:00.000Z")).sentence).toBe("Starts in 3 days");
  });
});

describe("formatTimeLeft", () => {
  it.each([
    [0, "less than an hour"],
    [59 * 60 * 1000, "less than an hour"],
    [60 * 60 * 1000, "1 hour"],
    [2 * 60 * 60 * 1000, "2 hours"],
    [24 * 60 * 60 * 1000, "1 day"],
    [25 * 60 * 60 * 1000, "1 day 1 hour"],
    [53 * 60 * 60 * 1000, "2 days 5 hours"],
  ])("%d ms → %s", (value, text) => {
    expect(formatTimeLeft(value)).toBe(text);
  });
});

describe("demoDeadlineSentence", () => {
  it("counts down to Monday 00:00 UTC before and during the weekend", () => {
    expect(demoDeadlineSentence(SATURDAY, at("2026-01-10T18:30:00.000Z"))).toBe("Demo due in 1 day 5 hours (Monday 00:00 UTC)");
    expect(demoDeadlineSentence(SATURDAY, at("2026-01-08T12:00:00.000Z"))).toBe("Demo due in 3 days 12 hours (Monday 00:00 UTC)");
    expect(demoDeadlineSentence(SATURDAY, at("2026-01-11T23:59:59.999Z"))).toBe("Demo due in less than an hour (Monday 00:00 UTC)");
  });

  it("is null from Monday 00:00 UTC, when demos are refused", () => {
    expect(demoDeadlineSentence(SATURDAY, at("2026-01-12T00:00:00.000Z"))).toBeNull();
    expect(demoDeadlineSentence(SATURDAY, at("2026-01-20T00:00:00.000Z"))).toBeNull();
  });
});
