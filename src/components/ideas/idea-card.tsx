import Link from "next/link";
import { IDEA_EXCERPT_LENGTH, TEAM_MAX_MEMBERS } from "@/config/ideas";
import { FitSummary } from "@/components/matching/fit-summary";
import { weekendCountdown } from "@/lib/countdown";
import { formatWeekendDate } from "@/lib/format-date";
import type { MatchResult } from "@/lib/matching";
import type { IdeaCard as IdeaCardData } from "@/server/queries/ideas";
import { StackTags } from "./stack-tags";

export function excerpt(text: string, max: number = IDEA_EXCERPT_LENGTH): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

/**
 * One idea in the browse list. The title links to the detail page. `fit` is the
 * viewer's best-fitting open role (F-12), only for a signed-in viewer with a completed profile.
 * `now` is the server's clock for this request (deps.now()), used for the countdown line.
 */
export function IdeaCard({ idea, now, fit = null }: { idea: IdeaCardData; now: Date; fit?: MatchResult | null }) {
  const titleId = `idea-${idea.id}-title`;
  return (
    <article aria-labelledby={titleId} className="flex h-full flex-col gap-3 rounded-lg border border-line bg-surface p-5 shadow-card">
      <div className="space-y-0.5">
        <p className="font-mono text-xs font-semibold uppercase tracking-wider text-ink-muted">
          <time dateTime={idea.weekendDate.toISOString().slice(0, 10)}>{formatWeekendDate(idea.weekendDate)}</time>
        </p>
        <p className="text-sm font-semibold text-ink" data-testid="idea-countdown">
          {weekendCountdown(idea.weekendDate, now).sentence}
        </p>
      </div>
      <h2 id={titleId} className="text-lg leading-snug [overflow-wrap:anywhere]">
        <Link href={`/ideas/${idea.id}`} className="text-ink hover:text-accent">
          {idea.title}
        </Link>
      </h2>
      <p className="text-sm text-ink-muted [overflow-wrap:anywhere]">{excerpt(idea.problem)}</p>
      <StackTags stack={idea.stack} label={`Stack for ${idea.title}`} />
      {fit ? <FitSummary fit={fit} testId="idea-fit" /> : null}
      <dl className="mt-auto grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
        <dt className="font-semibold">Open roles</dt>
        <dd className="[overflow-wrap:anywhere]">{idea.openRoles.length > 0 ? idea.openRoles.join(", ") : "None — team is full"}</dd>
        <dt className="font-semibold">Team</dt>
        <dd>
          {idea.memberCount} of {TEAM_MAX_MEMBERS}
        </dd>
      </dl>
    </article>
  );
}
