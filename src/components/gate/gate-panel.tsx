import type { ReactNode } from "react";
import { Card } from "@/components/ui";
import { GATE_THRESHOLDS } from "@/config/gate";
import { getCurrentUser } from "@/server/auth/session";
import { getGateView, type GateStatus, type GateView } from "@/server/gate/check";
import { qualifySentence } from "@/server/gate/evaluate";
import { GateTable } from "./gate-table";
import { RecheckButton } from "./recheck-button";
import { VerifiedBadge } from "./verified-badge";

const checkedAtFormat = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

const BUTTON_LABELS: Record<GateStatus, string> = {
  UNCHECKED: "Check now",
  ERROR: "Retry",
  PASSED: "Re-check",
  FAILED: "Re-check",
};

function CheckedAt({ date }: { date: Date | null }) {
  if (!date) return null;
  return (
    <>
      {" "}
      Checked <time dateTime={date.toISOString()}>{checkedAtFormat.format(date)} UTC</time>.
    </>
  );
}

function StatusLine({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="mt-3" data-testid="gate-status">
      {children}
    </p>
  );
}

function GateBody({ view }: { view: GateView }) {
  switch (view.status) {
    case "PASSED":
      return (
        <div>
          <StatusLine>
            <VerifiedBadge /> <strong>Verified developer.</strong> You can post ideas and ask to join teams.
            <CheckedAt date={view.checkedAt} />
          </StatusLine>
        </div>
      );
    case "FAILED": {
      const sentence = view.checks ? qualifySentence(view.checks) : null;
      return (
        <div>
          <StatusLine>
            <strong>Not verified yet.</strong> Your GitHub account does not meet every requirement.
            <CheckedAt date={view.checkedAt} />
          </StatusLine>
          {view.checks ? <GateTable checks={view.checks} /> : null}
          {sentence ? <p className="mt-3 font-medium">{sentence}</p> : null}
          <p className="mt-2 text-sm text-ink-muted">
            You can still sign in, edit your profile and browse ideas.
          </p>
        </div>
      );
    }
    case "ERROR":
      return (
        <div>
          <StatusLine>
            <strong>We could not reach GitHub to check your account.</strong> This does not count against you:
            you are neither verified nor failed. Please try again in a minute.
          </StatusLine>
        </div>
      );
    case "UNCHECKED":
      return (
        <div>
          <StatusLine>
            <strong>Not checked yet.</strong> We have not checked your GitHub account yet.
          </StatusLine>
        </div>
      );
  }
}

/**
 * GitHub experience gate panel for the signed-in user. Reads the stored result
 * only (never calls GitHub while rendering); the button runs a fresh check.
 * Renders nothing for signed-out visitors.
 */
export async function GatePanel() {
  const user = await getCurrentUser();
  if (!user) return null;
  const view = await getGateView(user.id, new Date());
  if (!view) return null;

  return (
    <section aria-labelledby="gate-panel-title" data-testid="gate-panel">
      <Card>
        <h2 id="gate-panel-title" className="text-xl">
          GitHub experience check
        </h2>
        <p className="mt-2 text-sm text-ink-muted">
          To post an idea or ask to join a team, your GitHub account needs to be at least{" "}
          {GATE_THRESHOLDS.minAccountAgeDays} days old, with at least {GATE_THRESHOLDS.minMergedPrs} merged pull
          requests and {GATE_THRESHOLDS.minContributions} contributions in the last 12 months.
        </p>
        <GateBody view={view} />
        <RecheckButton label={BUTTON_LABELS[view.status]} />
      </Card>
    </section>
  );
}
