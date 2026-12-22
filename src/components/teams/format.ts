import type { TeamStatus } from "@/generated/prisma/enums";
import type { BadgeTone } from "@/components/ui";

export function displayName(user: { username: string | null; name: string | null }): string {
  return user.name ?? user.username ?? "Unknown developer";
}

export const STATUS_LABEL: Record<TeamStatus, string> = {
  FORMING: "Forming",
  STARTED: "Building",
  SHIPPED: "Shipped",
};

export const STATUS_TONE: Record<TeamStatus, BadgeTone> = {
  FORMING: "warning",
  STARTED: "accent",
  SHIPPED: "success",
};
