import { describe, expect, it } from "vitest";
import { GATE_THRESHOLDS } from "@/config/gate";
import { addUtcDays } from "@/lib/dates";
import { accountAgeDays, evaluateGate, gapText, qualifySentence } from "@/server/gate/evaluate";

const NOW = new Date("2026-01-07T12:00:00.000Z");

function stats(overrides: { ageDays?: number; mergedPrs?: number; contributions?: number } = {}) {
  return {
    createdAt: addUtcDays(NOW, -(overrides.ageDays ?? 365)),
    mergedPrs: overrides.mergedPrs ?? 20,
    contributions: overrides.contributions ?? 200,
  };
}

function checkByKey(result: ReturnType<typeof evaluateGate>, key: string) {
  const found = result.checks.find((c) => c.key === key);
  if (!found) throw new Error(`missing check ${key}`);
  return found;
}

describe("evaluateGate", () => {
  it("passes at exactly the thresholds (365 days, 20 PRs, 200 contributions)", () => {
    const result = evaluateGate(stats(), NOW, GATE_THRESHOLDS);
    expect(result.status).toBe("PASSED");
    expect(result.checks).toEqual([
      { key: "accountAge", label: "Account age", actual: 365, required: 365, passed: true, gap: 0 },
      { key: "mergedPrs", label: "Merged pull requests", actual: 20, required: 20, passed: true, gap: 0 },
      {
        key: "contributions",
        label: "Contributions in the last 12 months",
        actual: 200,
        required: 200,
        passed: true,
        gap: 0,
      },
    ]);
  });

  it("fails with a 1-day gap when the account is 364 days old", () => {
    const result = evaluateGate(stats({ ageDays: 364 }), NOW, GATE_THRESHOLDS);
    expect(result.status).toBe("FAILED");
    expect(checkByKey(result, "accountAge")).toMatchObject({ actual: 364, passed: false, gap: 1 });
    expect(checkByKey(result, "mergedPrs").passed).toBe(true);
    expect(checkByKey(result, "contributions").passed).toBe(true);
  });

  it("fails with a 1-PR gap at 19 merged pull requests", () => {
    const result = evaluateGate(stats({ mergedPrs: 19 }), NOW, GATE_THRESHOLDS);
    expect(result.status).toBe("FAILED");
    expect(checkByKey(result, "mergedPrs")).toMatchObject({ actual: 19, passed: false, gap: 1 });
    expect(checkByKey(result, "accountAge").passed).toBe(true);
    expect(checkByKey(result, "contributions").passed).toBe(true);
  });

  it("fails with a 1-contribution gap at 199 contributions", () => {
    const result = evaluateGate(stats({ contributions: 199 }), NOW, GATE_THRESHOLDS);
    expect(result.status).toBe("FAILED");
    expect(checkByKey(result, "contributions")).toMatchObject({ actual: 199, passed: false, gap: 1 });
    expect(checkByKey(result, "accountAge").passed).toBe(true);
    expect(checkByKey(result, "mergedPrs").passed).toBe(true);
  });

  it("reports the gap for each failing check", () => {
    const result = evaluateGate(stats({ ageDays: 200, mergedPrs: 12, contributions: 40 }), NOW, GATE_THRESHOLDS);
    expect(result.checks.map((c) => c.gap)).toEqual([165, 8, 160]);
  });

  it("uses the thresholds passed in", () => {
    const result = evaluateGate(stats({ mergedPrs: 5 }), NOW, { minAccountAgeDays: 365, minMergedPrs: 5, minContributions: 200 });
    expect(result.status).toBe("PASSED");
  });
});

describe("account age in UTC days", () => {
  it("counts UTC calendar days, not 24-hour periods (late-night creation passes on the anniversary)", () => {
    const createdAt = new Date("2025-01-07T23:30:00.000Z");
    const now = new Date("2026-01-07T00:30:00.000Z");
    expect(accountAgeDays(createdAt, now)).toBe(365);
    expect(evaluateGate({ createdAt, mergedPrs: 20, contributions: 200 }, now, GATE_THRESHOLDS).status).toBe("PASSED");
  });

  it("is one day short the UTC day before the anniversary, even 23 hours later", () => {
    const createdAt = new Date("2025-01-08T00:30:00.000Z");
    const now = new Date("2026-01-07T23:30:00.000Z");
    expect(accountAgeDays(createdAt, now)).toBe(364);
    expect(evaluateGate({ createdAt, mergedPrs: 20, contributions: 200 }, now, GATE_THRESHOLDS).status).toBe("FAILED");
  });

  it("uses the UTC date of a timestamp with an offset", () => {
    // 01:00 at +02:00 is 23:00 UTC on the previous day.
    const createdAt = new Date("2025-01-08T01:00:00+02:00");
    expect(accountAgeDays(createdAt, new Date("2026-01-07T00:00:00.000Z"))).toBe(365);
  });

  it("never goes negative", () => {
    expect(accountAgeDays(addUtcDays(NOW, 2), NOW)).toBe(0);
  });
});

describe("gap text", () => {
  it("names the gap in plain words", () => {
    expect(gapText({ key: "mergedPrs", gap: 8 })).toBe("8 more merged pull requests");
    expect(gapText({ key: "mergedPrs", gap: 1 })).toBe("1 more merged pull request");
    expect(gapText({ key: "accountAge", gap: 165 })).toBe("165 more days of account age");
    expect(gapText({ key: "contributions", gap: 160 })).toBe("160 more contributions");
    expect(gapText({ key: "contributions", gap: 0 })).toBe("Met");
  });

  it("builds the 'what would make you qualify' sentence from the failing checks only", () => {
    const result = evaluateGate(stats({ mergedPrs: 12, contributions: 40 }), NOW, GATE_THRESHOLDS);
    expect(qualifySentence(result.checks)).toBe(
      "You would qualify with 8 more merged pull requests and 160 more contributions.",
    );
    expect(qualifySentence(evaluateGate(stats(), NOW, GATE_THRESHOLDS).checks)).toBeNull();
  });
});
