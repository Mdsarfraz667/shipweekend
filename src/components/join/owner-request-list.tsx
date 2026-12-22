"use client";

import { useActionState } from "react";
import { Avatar } from "@/components/layout/avatar";
import { FitSummary } from "@/components/matching/fit-summary";
import { Badge, Button, EmptyState } from "@/components/ui";
import type { MatchResult } from "@/lib/matching";
import { acceptRequestAction, declineRequestAction, type DecisionState } from "@/server/actions/join-requests";
import { formatDate } from "@/lib/format-date";

export type OwnerRequestView = {
  id: string;
  status: "PENDING" | "ACCEPTED" | "DECLINED";
  message: string | null;
  createdAt: Date;
  decidedAt: Date | null;
  role: { id: string; name: string };
  requester: { id: string; name: string | null; username: string | null; image: string | null };
};

export type OwnerRequestListProps = {
  ideaId: string;
  pending: OwnerRequestView[];
  /** Already decided requests (shown below, read-only). */
  decided?: OwnerRequestView[];
  /** Why each pending requester fits the role they asked for, by request id (F-12). */
  fits?: Record<string, MatchResult>;
};

const IDLE: DecisionState = { status: "idle" };

function displayName(requester: OwnerRequestView["requester"]): string {
  return requester.name ?? requester.username ?? "Unknown developer";
}

/** Owner view: pending join requests with Accept / Decline, then decided ones. */
export function OwnerRequestList({ ideaId, pending, decided = [], fits = {} }: OwnerRequestListProps) {
  return (
    <section aria-labelledby="join-requests-title" className="space-y-4">
      <h2 id="join-requests-title" className="text-lg font-bold">
        Join requests <span className="font-normal text-ink-muted">({pending.length} pending)</span>
      </h2>
      {pending.length === 0 ? (
        <EmptyState headingLevel={3} title="No pending requests" description="When developers ask to join, they show up here." />
      ) : (
        <ul className="space-y-3">
          {pending.map((request) => (
            <PendingRequest key={request.id} ideaId={ideaId} request={request} fit={fits[request.id] ?? null} />
          ))}
        </ul>
      )}
      {decided.length > 0 ? (
        <details className="rounded-md border border-line px-4 py-3">
          <summary className="cursor-pointer font-semibold">Decided ({decided.length})</summary>
          <ul className="mt-3 space-y-2">
            {decided.map((request) => (
              <li key={request.id} className="flex flex-wrap items-center gap-2 text-sm">
                <Badge tone={request.status === "ACCEPTED" ? "success" : "neutral"}>
                  {request.status === "ACCEPTED" ? "Accepted" : "Declined"}
                </Badge>
                <span>
                  {displayName(request.requester)} · {request.role.name}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

function PendingRequest({
  ideaId,
  request,
  fit,
}: {
  ideaId: string;
  request: OwnerRequestView;
  fit: MatchResult | null;
}) {
  const [acceptState, accept, accepting] = useActionState(acceptRequestAction.bind(null, request.id, ideaId), IDLE);
  const [declineState, decline, declining] = useActionState(declineRequestAction.bind(null, request.id, ideaId), IDLE);
  const busy = accepting || declining;
  const name = displayName(request.requester);
  const error = [acceptState, declineState].find((s) => s.status === "error")?.message;
  const titleId = `join-request-${request.id}`;

  return (
    <li aria-labelledby={titleId} className="rounded-md border border-line bg-surface p-4">
      <div className="flex flex-wrap items-start gap-3">
        <Avatar name={name} image={request.requester.image} size={40} />
        <div className="min-w-0 flex-1">
          <p id={titleId} className="font-semibold">
            {name}
            {request.requester.username ? (
              <span className="font-normal text-ink-muted"> @{request.requester.username}</span>
            ) : null}
          </p>
          <p className="text-sm text-ink-muted">
            wants <strong className="text-ink">{request.role.name}</strong> · {formatDate(request.createdAt)}
          </p>
          {request.message ? <p className="mt-2 whitespace-pre-line break-words">{request.message}</p> : null}
          {fit ? (
            <div className="mt-3">
              <FitSummary fit={fit} testId="requester-fit" />
            </div>
          ) : null}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <form action={accept}>
          <Button
            type="submit"
            size="sm"
            disabled={busy}
            aria-label={accepting ? undefined : `Accept ${name} as ${request.role.name}`}
            aria-describedby={error ? `${titleId}-error` : undefined}
          >
            {accepting ? "Accepting…" : "Accept"}
          </Button>
        </form>
        <form action={decline}>
          <Button
            type="submit"
            size="sm"
            variant="secondary"
            disabled={busy}
            aria-label={declining ? undefined : `Decline ${name}`}
          >
            {declining ? "Declining…" : "Decline"}
          </Button>
        </form>
      </div>
      {error ? (
        <p id={`${titleId}-error`} role="alert" className="mt-2 text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
    </li>
  );
}
