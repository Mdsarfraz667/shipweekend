import Link from "next/link";
import type { ReactNode } from "react";
import { Badge, buttonClasses, cn } from "@/components/ui";
import { isAllowedDemoUrl } from "@/config/demos";
import type { DemoMember } from "@/server/queries/demos";

const weekendFormat = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** "Sat 10 Jan 2026" (weekend dates are UTC calendar dates). */
export function formatWeekend(date: Date): string {
  return weekendFormat.format(date);
}

type ExternalLinkProps = {
  href: string;
  children: ReactNode;
  variant?: "primary" | "secondary";
  className?: string;
};

/**
 * Link to a user-supplied URL, opened in a new tab without opener or referrer.
 * Renders nothing when the URL is not an allowed https URL (defence in depth:
 * the service already rejects anything else).
 */
export function ExternalLink({ href, children, variant = "secondary", className }: ExternalLinkProps) {
  if (!isAllowedDemoUrl(href)) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={buttonClasses(variant, "sm", cn("min-h-11", className))}
    >
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

export function StackTags({ stack }: { stack: string[] }) {
  if (stack.length === 0) return null;
  return (
    <ul aria-label="Stack" className="flex flex-wrap gap-1.5">
      {stack.map((tag) => (
        <li key={tag}>
          <Badge>{tag}</Badge>
        </li>
      ))}
    </ul>
  );
}

function memberLabel(member: DemoMember): string {
  return member.name ?? member.username ?? "Unknown member";
}

/** Team members; names link to /u/<username>. `showRoles` adds each member's role. */
export function DemoMembers({ members, showRoles = false }: { members: DemoMember[]; showRoles?: boolean }) {
  return (
    <ul className={cn(showRoles ? "space-y-2" : "flex flex-wrap gap-x-3 gap-y-1")}>
      {members.map((member, index) => (
        <li key={member.username ?? `member-${index}`} className="text-sm">
          {member.username ? (
            <Link href={`/u/${encodeURIComponent(member.username)}`} className="font-semibold">
              {memberLabel(member)}
            </Link>
          ) : (
            <span className="font-semibold">{memberLabel(member)}</span>
          )}
          {showRoles ? <span className="text-ink-muted"> · {member.role}</span> : null}
        </li>
      ))}
    </ul>
  );
}
