/** GitHub experience gate thresholds (docs/PLAN.md §5). */
export const GATE_THRESHOLDS = {
  minAccountAgeDays: 365,
  minMergedPrs: 20,
  minContributions: 200,
  cacheHours: 24,
  recheckCooldownSeconds: 60,
} as const;

export type GateThresholds = typeof GATE_THRESHOLDS;
