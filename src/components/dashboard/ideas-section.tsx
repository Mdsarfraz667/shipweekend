import Link from "next/link";
import { IdeaStatusBadge } from "@/components/ideas/idea-status-badge";
import { RescheduleForm } from "@/components/ideas/reschedule-form";
import { toIsoDate } from "@/lib/dates";
import { formatWeekendDate } from "@/lib/format-date";
import type { Capped, DashboardIdea } from "@/server/queries/dashboard";
import { DashboardEmpty, DashboardSection, EMPTY_ACTIONS, ITEM_CLASSES, MoreNote } from "./section";

function pendingText(count: number): string {
  if (count === 0) return "No pending requests";
  return count === 1 ? "1 pending request" : `${count} pending requests`;
}

/** Every idea the viewer owns, newest first, with the same state word as the idea badge. */
export function IdeasSection({ ideas }: { ideas: Capped<DashboardIdea> }) {
  return (
    <DashboardSection id="my-ideas" title="My ideas" count={ideas.items.length + ideas.more}>
      {ideas.items.length === 0 ? (
        <DashboardEmpty
          title="You have not posted an idea yet"
          description="Post one and developers can ask to join your team for the weekend."
          action={EMPTY_ACTIONS.postIdea}
        />
      ) : (
        <ul className="space-y-3">
          {ideas.items.map((idea) => (
            <li key={idea.id} aria-labelledby={`my-idea-${idea.id}`} className={ITEM_CLASSES}>
              <div className="flex flex-wrap items-center gap-2">
                <IdeaStatusBadge availability={idea.availability} />
                <span className="font-mono text-sm text-ink-muted">
                  <time dateTime={toIsoDate(idea.weekendDate)}>{formatWeekendDate(idea.weekendDate)}</time>
                </span>
              </div>
              <h3 id={`my-idea-${idea.id}`} className="mt-2 text-lg">
                <Link href={`/ideas/${idea.id}`}>{idea.title}</Link>
              </h3>
              <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                <span data-testid="idea-members">
                  <strong>{idea.memberCount}</strong> of {idea.maxMembers} members
                </span>
                <span>{pendingText(idea.pendingCount)}</span>
              </p>
              {idea.teamId ? (
                <p className="mt-2 text-sm">
                  <Link href={`/teams/${idea.teamId}`}>
                    Team page<span className="sr-only"> for {idea.title}</span>
                  </Link>
                </p>
              ) : null}
              <div className="mt-3 empty:hidden">
                <RescheduleForm ideaId={idea.id} title={idea.title} canReschedule={idea.canReschedule} />
              </div>
            </li>
          ))}
        </ul>
      )}
      <MoreNote more={ideas.more} noun="ideas" />
    </DashboardSection>
  );
}
