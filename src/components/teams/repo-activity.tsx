import { EmptyState } from "@/components/ui";
import { describeRepoEvent } from "@/lib/github-webhook";
import { formatTimestamp } from "@/lib/format-date";
import type { RepoEventView } from "@/server/queries/repo-events";
import { ExternalLink } from "./external-link";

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
