const DATE_FORMAT = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

/** Stable on server and client (fixed locale and UTC), so no hydration mismatch. */
export function formatJoinDate(date: Date): string {
  return DATE_FORMAT.format(date);
}
