/** GitHub experience gate thresholds (docs/PLAN.md §5). */
export const GATE_THRESHOLDS = {
  minAccountAgeDays: 365,
  minMergedPrs: 20,
  minContributions: 200,
  cacheHours: 24,
  recheckCooldownSeconds: 60,
} as const;

export type GateThresholds = typeof GATE_THRESHOLDS;

/** Stable id of the gate panel on /settings/profile, so gate notices can link straight to it. */
export const GATE_PANEL_ID = "github-check";

/** Where every "see your GitHub numbers" link points. */
export const GATE_PANEL_HREF = `/settings/profile#${GATE_PANEL_ID}`;
