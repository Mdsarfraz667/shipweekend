import type { TeamDisplayStatus } from "@/lib/team-phase";
import type { BadgeTone } from "@/components/ui";

export function displayName(user: { username: string | null; name: string | null }): string {
  return user.name ?? user.username ?? "Unknown developer";
}

export const STATUS_TONE: Record<TeamDisplayStatus, BadgeTone> = {
  FORMING: "warning",
  STARTED: "accent",
  SHIPPED: "success",
  WEEKEND_OVER: "neutral",
};
