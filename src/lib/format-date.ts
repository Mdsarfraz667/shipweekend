/**
 * The one place dates are turned into display text. Everything is UTC and built by
 * hand (no Intl), so the server, the browser and every ICU version print the same
 * string and hydration never disagrees.
 *
 *   weekend date  "Sat 26 Dec 2026"
 *   plain date    "22 Dec 2026"
 *   timestamp     "22 Dec 2026, 20:36 UTC"
 */

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** "YYYY-MM-DD" strings are read as midnight UTC; Date values are used as they are. */
function toDate(value: Date | string): Date {
  return typeof value === "string" ? new Date(`${value}T00:00:00.000Z`) : value;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** "22 Dec 2026" */
export function formatDate(value: Date | string): string {
  const date = toDate(value);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/** "Sat 26 Dec 2026" — for weekend dates (UTC calendar days). Accepts "YYYY-MM-DD" too. */
export function formatWeekendDate(value: Date | string): string {
  const date = toDate(value);
  return `${WEEKDAYS[date.getUTCDay()]} ${formatDate(date)}`;
}

/** "22 Dec 2026, 20:36 UTC" */
export function formatTimestamp(value: Date): string {
  return `${formatDate(value)}, ${pad2(value.getUTCHours())}:${pad2(value.getUTCMinutes())} UTC`;
}
