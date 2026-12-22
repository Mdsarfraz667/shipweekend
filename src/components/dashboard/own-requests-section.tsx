import Link from "next/link";
import { Badge } from "@/components/ui";
import { toIsoDate } from "@/lib/dates";
import { formatDate, formatWeekendDate } from "@/lib/format-date";
import type { Capped, DashboardOwnRequest } from "@/server/queries/dashboard";
import { DashboardEmpty, DashboardSection, EMPTY_ACTIONS, ITEM_CLASSES, MoreNote } from "./section";

/** The viewer's own join requests that are still waiting for an owner, newest first. */
export function OwnRequestsSection({ requests }: { requests: Capped<DashboardOwnRequest> }) {
  return (
    <DashboardSection
      id="my-requests"
      title="My requests"
      count={requests.items.length + requests.more}
      description="Requests you sent that the owner has not decided yet."
    >
      {requests.items.length === 0 ? (
        <DashboardEmpty
          title="No requests waiting"
          description="Ask to join an idea and you can follow the request here."
          action={EMPTY_ACTIONS.browseIdeas}
        />
      ) : (
        <ul className="space-y-3">
          {requests.items.map((request) => (
            <li key={request.id} className={ITEM_CLASSES}>
              <p className="flex flex-wrap items-center gap-2">
                <Badge tone="warning">Pending</Badge>
                <span>
                  <strong>{request.roleName}</strong> on <Link href={`/ideas/${request.idea.id}`}>{request.idea.title}</Link>
                </span>
              </p>
              <p className="mt-1 text-sm text-ink-muted">
                Weekend of{" "}
                <time dateTime={toIsoDate(request.idea.weekendDate)}>{formatWeekendDate(request.idea.weekendDate)}</time> · sent{" "}
                {formatDate(request.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      )}
      <MoreNote more={requests.more} noun="requests" />
    </DashboardSection>
  );
}
