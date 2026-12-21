/** Team page limits (docs/PLAN.md §3–4, feature 7). */
export const TEAM_LIMITS = {
  /** The goal fills the blank in "By Sunday, a user can ___". */
  goalMin: 5,
  goalMax: 200,
  urlMax: 300,
  taskTitleMin: 2,
  taskTitleMax: 120,
  updateBodyMin: 1,
  updateBodyMax: 500,
  /** Same cap as the CHECK constraint on Team.memberCount. */
  maxMembers: 4,
  /** How many progress updates the team page shows (newest first). */
  updatesShown: 50,
  /** Safety cap on tasks loaded for one team page. */
  tasksShown: 200,
} as const;

export const GOAL_PREFIX = "By Sunday, a user can";
