/**
 * How much the owner dashboard (/dashboard, docs/FEATURES.md F-14) loads per section.
 * Above a cap the newest rows are shown (oldest first for pending requests, which are
 * a queue) and the page says "and N more".
 */
export const DASHBOARD_LIMITS = {
  ideas: 50,
  teams: 50,
  pendingRequests: 100,
  ownRequests: 50,
} as const;
