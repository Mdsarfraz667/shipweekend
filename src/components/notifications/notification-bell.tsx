import Link from "next/link";
import { badgeText, bellLabel } from "@/config/notifications";

/**
 * Header link to /notifications with the unread count. Server-rendered on each page load
 * (no polling, docs/FEATURES.md F-13). The accessible name is the sr-only sentence; the
 * icon and the visual badge are hidden from assistive technology.
 */
export function NotificationBell({ unread }: { unread: number }) {
  const badge = badgeText(unread);
  return (
    <Link
      href="/notifications"
      data-testid="notification-bell"
      className="relative inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md text-ink no-underline hover:bg-sunken"
    >
      <span className="sr-only">{bellLabel(unread)}</span>
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        width="22"
        height="22"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
        <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
      </svg>
      {badge ? (
        <span
          aria-hidden="true"
          data-testid="notification-badge"
          className="absolute right-0.5 top-0.5 inline-flex min-w-5 items-center justify-center rounded-pill bg-accent px-1 font-mono text-xs font-bold leading-5 text-on-accent"
        >
          {badge}
        </span>
      ) : null}
    </Link>
  );
}
