import type { TeamStatus } from "@/generated/prisma/enums";
import type { BadgeTone } from "@/components/ui";

const weekendFormat = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

const timeFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});

/** "Sat, Jan 10, 2026" (weekend dates are UTC calendar days). */
export function formatWeekendDate(date: Date): string {
  return weekendFormat.format(date);
}

/** "Jan 7, 12:00 UTC" — rendered on the server, so always UTC to stay deterministic. */
export function formatTimestamp(date: Date): string {
  return `${timeFormat.format(date)} UTC`;
}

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
