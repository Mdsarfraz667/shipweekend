import type { RateLimitRule } from "@/config/rate-limits";

/** Pure helpers for rate limiting: no clock, no database. */

const MINUTE = 60;
const HOUR = 60 * MINUTE;

export function rateLimitKey(rule: Pick<RateLimitRule, "name">, subject: string): string {
  return `${rule.name}:${subject}`;
}

/** Whole seconds from `now` to `end`, at least 1 ("0" would invite an immediate retry). */
export function secondsUntil(end: Date, now: Date): number {
  return Math.max(1, Math.ceil((end.getTime() - now.getTime()) / 1000));
}

function plural(count: number, unit: string): string {
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

/** "45 seconds", "12 minutes", "1 hour": rounded up, so waiting that long is always enough. */
export function formatWait(seconds: number): string {
  if (seconds < MINUTE) return plural(seconds, "second");
  const minutes = Math.ceil(seconds / MINUTE);
  if (minutes < MINUTE) return plural(minutes, "minute");
  return plural(Math.ceil(seconds / HOUR), "hour");
}

export function tooManyMessage(rule: Pick<RateLimitRule, "message">, retryAfterSeconds: number): string {
  return `${rule.message} Please try again in ${formatWait(retryAfterSeconds)}.`;
}
