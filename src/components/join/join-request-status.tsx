import { Badge, type BadgeTone } from "@/components/ui";
import type { JoinRequestStatus as RequestStatus } from "@/generated/prisma/enums";
import { formatJoinDate } from "./format";
import { JoinRequestOutcome } from "./join-request-outcome";

export type JoinRequestStatusProps = {
  /** The idea, so the status can confirm a request this tab has just sent. */
  ideaId: string;
  request: { status: RequestStatus; roleName: string; createdAt: Date; decidedAt: Date | null };
};

const STATUS: Record<RequestStatus, { label: string; tone: BadgeTone; text: string }> = {
  PENDING: { label: "Pending", tone: "warning", text: "The owner has not decided yet." },
  ACCEPTED: { label: "Accepted", tone: "success", text: "You are on the team." },
  DECLINED: { label: "Declined", tone: "neutral", text: "This request was not accepted. You cannot request this idea again." },
};

/** The current user's own request for this idea. */
export function JoinRequestStatus({ ideaId, request }: JoinRequestStatusProps) {
  const status = STATUS[request.status];
  const decided = request.decidedAt ? ` · decided ${formatJoinDate(request.decidedAt)}` : "";
  return (
    <section aria-labelledby="own-join-request-title" className="space-y-2">
      <h2 id="own-join-request-title" className="text-lg font-bold">
        Your request
      </h2>
      <JoinRequestOutcome ideaId={ideaId}>
        <p className="flex flex-wrap items-center gap-2">
          <Badge tone={status.tone}>{status.label}</Badge>
          <span>
            for <strong>{request.roleName}</strong>
          </span>
        </p>
        <p className="text-sm text-ink-muted">
          {status.text} Sent {formatJoinDate(request.createdAt)}
          {decided}.
        </p>
      </JoinRequestOutcome>
    </section>
  );
}
