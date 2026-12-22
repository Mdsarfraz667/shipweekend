"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { RequestDecision } from "@/components/join/request-decision";
import { Avatar } from "@/components/layout/avatar";
import { FitSummary } from "@/components/matching/fit-summary";
import { formatTimestamp } from "@/lib/format-date";
import type { Capped, DashboardPendingRequest } from "@/server/queries/dashboard";
import { DashboardEmpty, DashboardSection, EMPTY_ACTIONS, ITEM_CLASSES, MoreNote } from "./section";

function displayName(requester: DashboardPendingRequest["requester"]): string {
  return requester.name ?? requester.username ?? "Unknown developer";
}

/**
 * Pending requests across all the viewer's ideas, oldest first, with Accept / Decline.
 * A decision revalidates /dashboard, so the item leaves the list; before that happens
 * focus moves to the status line, which says what was done (keyboard and screen-reader
 * users are not dropped at the top of the page).
 */
export function PendingRequestsSection({ requests }: { requests: Capped<DashboardPendingRequest> }) {
  const [announcement, setAnnouncement] = useState("");
  const statusRef = useRef<HTMLParagraphElement>(null);
  const total = requests.items.length + requests.more;

  // After the commit that shows the message (and removes the decided item), move focus to it.
  useEffect(() => {
    if (announcement) statusRef.current?.focus();
  }, [announcement]);

  return (
    <DashboardSection
      id="pending-requests"
      title="Pending requests"
      count={total}
      description="People asking to join your ideas, oldest first."
    >
      <p ref={statusRef} tabIndex={-1} role="status" className="rounded-md text-sm font-medium text-success empty:hidden">
        {announcement}
      </p>
      {requests.items.length === 0 ? (
        <DashboardEmpty
          title="No pending requests"
          description="When developers ask to join one of your ideas, they show up here."
          action={EMPTY_ACTIONS.postIdea}
        />
      ) : (
        <ul className="space-y-3">
          {requests.items.map((request) => (
            <PendingRequestItem key={request.id} request={request} onDecided={setAnnouncement} />
          ))}
        </ul>
      )}
      <MoreNote more={requests.more} noun="requests" />
    </DashboardSection>
  );
}

function PendingRequestItem({ request, onDecided }: { request: DashboardPendingRequest; onDecided: (text: string) => void }) {
  const name = displayName(request.requester);
  const titleId = `dashboard-request-${request.id}`;
  const username = request.requester.username;
  const who = `${name} as ${request.roleName} on ${request.idea.title}`;

  return (
    <li aria-labelledby={titleId} className={ITEM_CLASSES}>
      <div className="flex flex-wrap items-start gap-3">
        <Avatar name={name} image={request.requester.image} size={40} />
        <div className="min-w-0 flex-1 space-y-1">
          <p id={titleId} className="font-semibold">
            {username ? <Link href={`/u/${encodeURIComponent(username)}`}>{name}</Link> : name}
            {username ? <span className="font-normal text-ink-muted"> @{username}</span> : null}
          </p>
          <p className="text-sm text-ink-muted">
            wants <strong className="text-ink">{request.roleName}</strong> on{" "}
            <Link href={`/ideas/${request.idea.id}`}>{request.idea.title}</Link>
          </p>
          <p className="text-sm text-ink-muted">
            Sent <time dateTime={request.createdAt.toISOString()}>{formatTimestamp(request.createdAt)}</time>
          </p>
          {request.message ? <p className="whitespace-pre-line pt-1">{request.message}</p> : null}
          {request.fit ? (
            <div className="pt-2">
              <FitSummary fit={request.fit} testId="requester-fit" />
            </div>
          ) : null}
        </div>
      </div>
      <RequestDecision
        requestId={request.id}
        ideaId={request.idea.id}
        acceptLabel={`Accept ${who}`}
        declineLabel={`Decline ${who}`}
        idPrefix={titleId}
        onDecided={(outcome) =>
          onDecided(outcome === "accepted" ? `Accepted ${who}.` : `Declined ${who}.`)
        }
      />
    </li>
  );
}
