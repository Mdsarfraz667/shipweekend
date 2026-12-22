/**
 * Where a team is in its weekend, derived from the stored status and the clock
 * (no schema change): a team whose weekend closed without shipping is "Weekend over".
 */
export type TeamStatusValue = "FORMING" | "STARTED" | "SHIPPED";
export type TeamDisplayStatus = TeamStatusValue | "WEEKEND_OVER";

export function teamDisplayStatus(status: TeamStatusValue, weekendOver: boolean): TeamDisplayStatus {
  if (status === "SHIPPED") return "SHIPPED";
  return weekendOver ? "WEEKEND_OVER" : status;
}

export const TEAM_STATUS_LABEL: Record<TeamDisplayStatus, string> = {
  FORMING: "Forming",
  STARTED: "Building",
  SHIPPED: "Shipped",
  WEEKEND_OVER: "Weekend over",
};

/**
 * "Who took part?" text for a team that has not started. Before the weekend ends the
 * team can still start, so the card must not say it never did.
 */
export function notStartedConfirmationNotice(weekendOver: boolean): string {
  return weekendOver
    ? "This team never started, so there is nothing to confirm."
    : "Confirming opens after the weekend, once the team has started.";
}
