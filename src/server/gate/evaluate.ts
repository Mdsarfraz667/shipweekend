/**
 * Pure gate rules (docs/PLAN.md §5). No I/O, no clock: `now` and the thresholds
 * are passed in so the exact boundaries can be unit-tested.
 */
import type { GateThresholds } from "@/config/gate";

const DAY_MS = 24 * 60 * 60 * 1000;

export type GateStats = {
  createdAt: Date;
  mergedPrs: number;
  contributions: number;
};

export type GateCheckKey = "accountAge" | "mergedPrs" | "contributions";

export type GateCheck = {
  key: GateCheckKey;
  label: string;
  actual: number;
  required: number;
  passed: boolean;
  /** How many more are needed; 0 when the check passes. */
  gap: number;
};

export type GateEvaluation = {
  status: "PASSED" | "FAILED";
  checks: GateCheck[];
};

type ThresholdsInput = Record<keyof Pick<GateThresholds, "minAccountAgeDays" | "minMergedPrs" | "minContributions">, number>;

function utcDayNumber(date: Date): number {
  return Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / DAY_MS);
}

/**
 * Account age in whole UTC calendar days: the number of UTC midnights between the
 * day the account was created and today. Never negative.
 */
export function accountAgeDays(createdAt: Date, now: Date): number {
  return Math.max(0, utcDayNumber(now) - utcDayNumber(createdAt));
}

function check(key: GateCheckKey, label: string, actual: number, required: number): GateCheck {
  const gap = Math.max(0, required - actual);
  return { key, label, actual, required, passed: gap === 0, gap };
}

export function evaluateGate(stats: GateStats, now: Date, thresholds: ThresholdsInput): GateEvaluation {
  const checks = [
    check("accountAge", "Account age", accountAgeDays(stats.createdAt, now), thresholds.minAccountAgeDays),
    check("mergedPrs", "Merged pull requests", stats.mergedPrs, thresholds.minMergedPrs),
    check("contributions", "Contributions in the last 12 months", stats.contributions, thresholds.minContributions),
  ];
  return { status: checks.every((c) => c.passed) ? "PASSED" : "FAILED", checks };
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The value with its unit, e.g. "365 days", "1 merged pull request". */
export function formatGateValue(key: GateCheckKey, value: number): string {
  switch (key) {
    case "accountAge":
      return plural(value, "day", "days");
    case "mergedPrs":
      return plural(value, "merged pull request", "merged pull requests");
    case "contributions":
      return plural(value, "contribution", "contributions");
  }
}

/** "8 more merged pull requests", or "Met" when the check passes. */
export function gapText(check: Pick<GateCheck, "key" | "gap">): string {
  if (check.gap === 0) return "Met";
  switch (check.key) {
    case "accountAge":
      return `${plural(check.gap, "more day", "more days")} of account age`;
    case "mergedPrs":
      return plural(check.gap, "more merged pull request", "more merged pull requests");
    case "contributions":
      return plural(check.gap, "more contribution", "more contributions");
  }
}

function joinWithAnd(parts: string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** Plain-language "what would make you qualify" sentence; null when every check passes. */
export function qualifySentence(checks: GateCheck[]): string | null {
  const missing = checks.filter((c) => !c.passed).map((c) => gapText(c));
  if (missing.length === 0) return null;
  return `You would qualify with ${joinWithAnd(missing)}.`;
}
