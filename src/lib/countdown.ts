/**
 * Where a weekend is, in plain words (F-15). Pure: the clock is a parameter, and the
 * server passes `deps.now()`, so the sentence is correct at page load and never
 * disagrees with the server's own rules (D-018: the weekend closes Monday 00:00 UTC).
 *
 * Rules (all UTC; the weekend runs from Saturday 00:00 to Monday 00:00):
 *   before, more than 24 h to go     "Starts in N days" (whole days, rounded up)
 *   before, 1 h to 24 h to go        "Starts tomorrow" (the Friday before)
 *   before, under 1 h to go          "Starts in less than an hour"
 *   during                           "Weekend in progress: 1 day 5 hours left"
 *                                    (time to Monday 00:00, rounded down, zero units
 *                                    dropped; under 1 h: "less than an hour left")
 *   after, on the Monday             "Ended today"
 *   after, on the Tuesday            "Ended yesterday"
 *   after, later                     "Ended N days ago" (UTC calendar days since Monday)
 */
import { startOfUtcDay, weekendEnd } from "@/lib/dates";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export type CountdownPhase = "before" | "during" | "after";

export type WeekendCountdown = { phase: CountdownPhase; sentence: string };

function plural(count: number, unit: string): string {
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

/** "1 day 5 hours", "2 days", "3 hours"; under one hour: "less than an hour". Rounded down. */
export function formatTimeLeft(ms: number): string {
  if (ms < HOUR_MS) return "less than an hour";
  const days = Math.floor(ms / DAY_MS);
  const hours = Math.floor((ms % DAY_MS) / HOUR_MS);
  const parts = [days > 0 ? plural(days, "day") : null, hours > 0 ? plural(hours, "hour") : null];
  return parts.filter((part): part is string => part !== null).join(" ");
}

function beforeSentence(msToStart: number): string {
  if (msToStart > DAY_MS) return `Starts in ${plural(Math.ceil(msToStart / DAY_MS), "day")}`;
  if (msToStart >= HOUR_MS) return "Starts tomorrow";
  return "Starts in less than an hour";
}

function afterSentence(end: Date, now: Date): string {
  const daysAgo = Math.round((startOfUtcDay(now).getTime() - end.getTime()) / DAY_MS);
  if (daysAgo <= 0) return "Ended today";
  if (daysAgo === 1) return "Ended yesterday";
  return `Ended ${daysAgo} days ago`;
}

export function weekendCountdown(weekendDate: Date, now: Date): WeekendCountdown {
  const start = startOfUtcDay(weekendDate);
  const end = weekendEnd(weekendDate);
  const t = now.getTime();
  if (t < start.getTime()) return { phase: "before", sentence: beforeSentence(start.getTime() - t) };
  if (t < end.getTime()) {
    return { phase: "during", sentence: `Weekend in progress: ${formatTimeLeft(end.getTime() - t)} left` };
  }
  return { phase: "after", sentence: afterSentence(end, now) };
}

/**
 * "Demo due in 1 day 5 hours (Monday 00:00 UTC)" while the weekend has not closed;
 * null once it has (demos are refused from Monday 00:00 UTC, see submitDemo).
 */
export function demoDeadlineSentence(weekendDate: Date, now: Date): string | null {
  const msLeft = weekendEnd(weekendDate).getTime() - now.getTime();
  if (msLeft <= 0) return null;
  return `Demo due in ${formatTimeLeft(msLeft)} (Monday 00:00 UTC)`;
}
