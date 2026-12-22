import type { BadgeTone } from "@/components/ui/badge";
import { weekendEnd } from "@/lib/dates";

/**
 * What the idea detail page says about an idea, so the badge next to the weekend
 * never claims "Open" when nobody can join. "OPEN" matches the browse rule
 * (src/server/queries/ideas.ts browseWhere): idea OPEN, team FORMING, an unfilled
 * role, and the weekend not over yet.
 */
export type IdeaAvailability = "OPEN" | "TEAM_FULL" | "BUILDING" | "SHIPPED" | "WEEKEND_OVER" | "CLOSED";

export type IdeaAvailabilityInput = {
  status: "OPEN" | "CLOSED";
  weekendDate: Date;
  team: { status: "FORMING" | "STARTED" | "SHIPPED" } | null;
  /** How many role slots have no member. */
  openSlots: number;
};

export function ideaAvailability(idea: IdeaAvailabilityInput, now: Date): IdeaAvailability {
  if (idea.status === "CLOSED") return "CLOSED";
  if (idea.team?.status === "SHIPPED") return "SHIPPED";
  const weekendOver = now.getTime() >= weekendEnd(idea.weekendDate).getTime();
  if (weekendOver) return "WEEKEND_OVER";
  if (idea.team?.status === "STARTED") return "BUILDING";
  if (idea.openSlots === 0) return "TEAM_FULL";
  return "OPEN";
}

export const AVAILABILITY_LABEL: Record<IdeaAvailability, string> = {
  OPEN: "Open",
  TEAM_FULL: "Team full",
  BUILDING: "Building",
  SHIPPED: "Shipped",
  WEEKEND_OVER: "Weekend over",
  CLOSED: "Closed",
};

export const AVAILABILITY_TONE: Record<IdeaAvailability, BadgeTone> = {
  OPEN: "success",
  TEAM_FULL: "neutral",
  BUILDING: "accent",
  SHIPPED: "success",
  WEEKEND_OVER: "neutral",
  CLOSED: "neutral",
};
