import { describe, expect, it } from "vitest";
import { RATE_LIMITS } from "@/config/rate-limits";
import { formatWait, rateLimitKey, secondsUntil, tooManyMessage } from "@/lib/rate-limit";

const NOW = new Date("2026-01-07T12:00:00.000Z");
const after = (ms: number) => new Date(NOW.getTime() + ms);

describe("secondsUntil", () => {
  it.each([
    { ms: 60_000, seconds: 60 },
    { ms: 59_001, seconds: 60 },
    { ms: 1, seconds: 1 },
    // A window that ends now or has ended still asks for a wait of 1: "0" would mean "retry in a tight loop".
    { ms: 0, seconds: 1 },
    { ms: -5_000, seconds: 1 },
  ])("$ms ms left → $seconds", ({ ms, seconds }) => {
    expect(secondsUntil(after(ms), NOW)).toBe(seconds);
  });
});

describe("formatWait", () => {
  it.each([
    [1, "1 second"],
    [59, "59 seconds"],
    [60, "1 minute"],
    [61, "2 minutes"],
    [3540, "59 minutes"],
    [3541, "1 hour"],
    [3600, "1 hour"],
    [3601, "2 hours"],
  ])("%i seconds → %s", (seconds, text) => {
    expect(formatWait(seconds)).toBe(text);
  });
});

describe("rateLimitKey", () => {
  it("keeps rules and subjects apart", () => {
    const keys = [
      rateLimitKey(RATE_LIMITS.postIdea, "a"),
      rateLimitKey(RATE_LIMITS.postIdea, "b"),
      rateLimitKey(RATE_LIMITS.joinRequest, "a"),
    ];
    expect(new Set(keys).size).toBe(3);
  });
});

describe("tooManyMessage", () => {
  it("says what happened and when to try again", () => {
    expect(tooManyMessage(RATE_LIMITS.postIdea, 720)).toBe(
      "You have posted a lot of ideas in a short time. Please try again in 12 minutes.",
    );
  });
});

describe("RATE_LIMITS", () => {
  const rules = Object.values(RATE_LIMITS);

  it("has unique names and positive whole numbers", () => {
    expect(new Set(rules.map((rule) => rule.name)).size).toBe(rules.length);
    for (const rule of rules) {
      expect(Number.isInteger(rule.limit) && rule.limit > 0).toBe(true);
      expect(Number.isInteger(rule.windowSeconds) && rule.windowSeconds > 0).toBe(true);
    }
  });
});
