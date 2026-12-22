/** Date helpers for "weekend date" maths. All calculations are in UTC. */

const SATURDAY = 6;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Midnight UTC of the given instant's UTC calendar day. */
export function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

export function addUtcDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

export function isSaturday(date: Date): boolean {
  return date.getUTCDay() === SATURDAY;
}

/**
 * The next Saturday strictly after `from`'s UTC day, at midnight UTC.
 * If `from` is a Saturday, returns the Saturday one week later.
 */
export function nextSaturday(from: Date): Date {
  const day = startOfUtcDay(from);
  const diff = (SATURDAY - day.getUTCDay() + 7) % 7 || 7;
  return addUtcDays(day, diff);
}

/** End of the weekend that starts on `saturday`: Monday 00:00 UTC. */
export function weekendEnd(saturday: Date): Date {
  return addUtcDays(startOfUtcDay(saturday), 2);
}

/** True from Monday 00:00 UTC after the weekend that starts on `saturday`. */
export function isWeekendOver(saturday: Date, now: Date): boolean {
  return now.getTime() >= weekendEnd(saturday).getTime();
}

/** "YYYY-MM-DD" for a UTC date (the form used in URLs and <input type="date">). */
export function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Parses "YYYY-MM-DD" as midnight UTC; null when invalid. */
export function parseIsoDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || toIsoDate(date) !== value ? null : date;
}
