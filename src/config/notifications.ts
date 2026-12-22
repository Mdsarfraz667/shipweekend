/** In-app notifications (docs/FEATURES.md F-13, docs/DECISIONS.md D-021). */

/** Notifications per page on /notifications, newest first. */
export const NOTIFICATIONS_PAGE_SIZE = 20;

/** Highest page number accepted from `?page=`; larger values are treated as this one. */
export const NOTIFICATIONS_MAX_PAGE = 1_000;

/** The header badge shows the exact count up to this number, then "<cap>+". */
export const NOTIFICATION_BADGE_CAP = 9;

/** Badge text for an unread count: "" for none, "3", or "9+" above the cap. */
export function badgeText(unread: number): string {
  if (unread <= 0) return "";
  return unread > NOTIFICATION_BADGE_CAP ? `${NOTIFICATION_BADGE_CAP}+` : String(unread);
}

/** Accessible name of the header bell: "Notifications, 3 unread" / "Notifications, no unread". */
export function bellLabel(unread: number): string {
  return unread > 0 ? `Notifications, ${unread} unread` : "Notifications, no unread";
}
