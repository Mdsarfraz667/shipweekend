import { EmptyState } from "@/components/ui";
import { describeRepoEvent } from "@/lib/github-webhook";
import { formatTimestamp } from "@/lib/format-date";
import type { RepoEventView } from "@/server/queries/repo-events";
import { ExternalLink } from "./external-link";

/** What the owner needs to add the webhook. The secret itself is never passed to the page. */
export type WebhookSetup = {
  /** `<app origin>/api/webhooks/github`, or null when AUTH_URL is not set. */
  payloadUrl: string | null;
  secretConfigured: boolean;
};

function linkLabel(event: RepoEventView): string {
  if (event.type === "PUSH") return "Compare on GitHub";
  if (event.prNumber !== null) return `Pull request #${event.prNumber} on GitHub`;
  return "View on GitHub";
}

type RepoActivitySectionProps = { events: RepoEventView[]; isOwner: boolean };

/**
 * F-16 "Repo activity": the newest pushes and pull requests from the signed GitHub
 * webhook. Every value is rendered as React text (escaped); links go through ExternalLink.
 */
export function RepoActivitySection({ events, isOwner }: RepoActivitySectionProps) {
  return (
    <section aria-labelledby="repo-activity-heading" className="space-y-4">
      <h2 id="repo-activity-heading" className="text-xl">
        Repo activity
      </h2>
      {events.length === 0 ? (
        <EmptyState
          headingLevel={3}
          title="No repo activity yet"
          description={
            isOwner
              ? "Connect the repository below (in the Links card) to show pushes and pull requests here."
              : "Pushes and pull requests show up here once the owner connects the repository."
          }
        />
      ) : (
        <ul className="space-y-2" aria-labelledby="repo-activity-heading" data-testid="repo-activity">
          {events.map((event) => (
            <li key={event.id} className="rounded-md border border-line bg-surface p-3">
              <p className="break-words">{describeRepoEvent(event)}</p>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <time dateTime={event.occurredAt.toISOString()} className="font-mono text-ink-muted">
                  {formatTimestamp(event.occurredAt)}
                </time>
                {event.url ? <ExternalLink href={event.url} label={linkLabel(event)} /> : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

type ConnectRepoActivityProps = { hasRepoUrl: boolean; webhook: WebhookSetup };

/** Owner-only block in the Links card: how to add the GitHub webhook. */
export function ConnectRepoActivity({ hasRepoUrl, webhook }: ConnectRepoActivityProps) {
  return (
    <div className="space-y-2 border-t border-line pt-4 text-sm" data-testid="connect-repo-activity">
      <h3 className="text-base font-bold">Connect repo activity</h3>
      {!hasRepoUrl ? (
        <p className="text-ink-muted">Save the repository link first.</p>
      ) : !webhook.secretConfigured ? (
        <p className="text-ink-muted">
          Webhook secret is not configured on this server. Ask the person who runs ShipWeekend to set it.
        </p>
      ) : (
        <ol className="list-decimal space-y-1 pl-5">
          <li>On GitHub, open the repository&apos;s Settings → Webhooks → Add webhook.</li>
          <li>
            Payload URL:{" "}
            <code className="break-all font-mono" data-testid="webhook-payload-url">
              {webhook.payloadUrl ?? "<this site's address>/api/webhooks/github"}
            </code>
          </li>
          <li>
            Content type: <code className="font-mono">application/json</code>
          </li>
          <li>Secret: ask the person who runs ShipWeekend. It is never shown on this page.</li>
          <li>Events: choose &ldquo;Let me select individual events&rdquo;, then tick Pushes and Pull requests.</li>
          <li>Save. GitHub sends a ping, which appears under Repo activity.</li>
        </ol>
      )}
    </div>
  );
}
