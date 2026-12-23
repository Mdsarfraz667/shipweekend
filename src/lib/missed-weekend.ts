import { isWeekendOver, nextSaturday } from "@/lib/dates";
import type { TeamStatusValue } from "@/lib/team-phase";

/**
 * F-18 "A weekend that has passed" (docs/DECISIONS.md D-026). Pure: the clock is a parameter.
 *
 * An idea is "missed" when its weekend is over (Monday 00:00 UTC after the Saturday, the one
 * rule in isWeekendOver) and its team never started. Only a missed idea can be moved.
 */

export type MissedInput = {
  status: "OPEN" | "CLOSED";
  weekendDate: Date;
  /** null when the idea has no team row (should not happen; treated as not movable). */
  teamStatus: TeamStatusValue | null;
};

/** True for an OPEN idea whose team is still FORMING and whose weekend is over. */
export function isMissed(idea: MissedInput, now: Date): boolean {
  return idea.status === "OPEN" && idea.teamStatus === "FORMING" && isWeekendOver(idea.weekendDate, now);
}

/**
 * The new weekend date for "Move to the next weekend": the coming Saturday in UTC, strictly
 * after today (on a Saturday that is the Saturday one week later). Same rule as the create
 * form's first choice, so the new date is always one the idea form itself accepts.
 */
export function rescheduleTarget(now: Date): Date {
  return nextSaturday(now);
}

/** Plain messages for the refusals (error code WEEKEND_OVER) and the idea page notice. */
export const MISSED_MESSAGES = {
  request: "This weekend has passed, so the team takes no new requests.",
  accept: "This weekend has passed, so nobody can join now. Move the idea to the next weekend first.",
  start: "This weekend has passed, so the team cannot start. Move the idea to the next weekend first.",
} as const;
