import "server-only";
import Link from "next/link";
import type { ReactNode } from "react";
import type { GateStatus } from "@/generated/prisma/client";
import { ButtonLink, Card } from "@/components/ui";
import { getCurrentUser } from "@/server/auth/session";
import { getDeps } from "@/server/deps";
import {
  getJoinRequestsForOwner,
  getJoinSectionData,
  getOwnJoinRequest,
  getViewerGateStatus,
} from "@/server/queries/join-requests";
import { JoinRequestForm } from "./join-request-form";
import { JoinRequestStatus } from "./join-request-status";
import { OwnerRequestList } from "./owner-request-list";
import { GATE_PANEL_HREF } from "@/config/gate";
import { getRequesterFits } from "@/server/queries/matching";

export type JoinSectionProps = { ideaId: string };

const GATE_NOTES: Partial<Record<GateStatus, string>> = {
  UNCHECKED: "We will check your GitHub experience when you send the request.",
  ERROR: "Our last GitHub check could not finish. We will try again when you send the request.",
};

/**
 * The join area of /ideas/[id]. Reads the viewer and the data, then renders:
 * owner → OwnerRequestList · member → nothing · own request → its status ·
 * signed out → sign-in link · gate FAILED → profile link · otherwise → JoinRequestForm
 * (with a note when the gate is UNCHECKED/ERROR: sending the request runs the GitHub check).
 * Display only: every rule is enforced again by the service on submit.
 */
export async function JoinSection({ ideaId }: JoinSectionProps) {
  const [data, viewer] = await Promise.all([getJoinSectionData(ideaId, getDeps().now()), getCurrentUser()]);
  if (!data) return null;

  if (viewer?.id === data.ownerId) {
    const [requests, fits] = await Promise.all([
      getJoinRequestsForOwner(ideaId, viewer.id),
      getRequesterFits(ideaId, viewer.id),
    ]);
    if (!requests) return null;
    return (
      <Card>
        <OwnerRequestList ideaId={ideaId} pending={requests.pending} decided={requests.decided} fits={fits ?? {}} />
      </Card>
    );
  }
  if (viewer && data.memberUserIds.includes(viewer.id)) return null;

  if (viewer) {
    const own = await getOwnJoinRequest(ideaId, viewer.id);
    if (own) {
      return (
        <Card>
          <JoinRequestStatus ideaId={ideaId} request={own} />
        </Card>
      );
    }
  }

  if (data.closedReason) return <Notice title="Not taking requests">{data.closedReason}</Notice>;

  if (!viewer) {
    const callbackUrl = encodeURIComponent(`/ideas/${ideaId}`);
    return (
      <Notice title="Want to join this team?">
        <p>Sign in with GitHub to request a role.</p>
        <ButtonLink href={`/signin?callbackUrl=${callbackUrl}`} className="mt-3">
          Sign in to request
        </ButtonLink>
      </Notice>
    );
  }

  const gate = await getViewerGateStatus(viewer.id);
  if (gate === "FAILED") {
    return (
      <Notice title="GitHub experience required">
        <p>Your GitHub account does not meet the experience requirements yet.</p>
        <ProfileLink>See what is missing</ProfileLink>
      </Notice>
    );
  }
  if (gate === null) return null;

  // UNCHECKED / ERROR: the service runs one GitHub check when the request is sent
  // (requireEligibleDeveloper), so show the form with a note instead of a dead end.
  const gateNote = GATE_NOTES[gate];
  const openRoles = data.roles.filter((role) => !role.filled).map(({ id, name }) => ({ id, name }));
  return (
    <Card>
      {gateNote ? <p className="mb-3 text-sm text-ink-muted">{gateNote}</p> : null}
      <JoinRequestForm ideaId={ideaId} roles={openRoles} />
    </Card>
  );
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <section aria-label={title} className="space-y-1">
        <h2 className="text-lg font-bold">{title}</h2>
        <div className="text-ink-muted">{children}</div>
      </section>
    </Card>
  );
}

function ProfileLink({ children }: { children: ReactNode }) {
  return (
    <p className="mt-2">
      <Link href={GATE_PANEL_HREF} className="font-semibold text-accent-ink underline">
        {children}
      </Link>
    </p>
  );
}
