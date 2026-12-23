import Link from "next/link";
import type { ReactNode } from "react";
import { excerpt } from "@/components/ideas/idea-card";
import { StackTags } from "@/components/ideas/stack-tags";
import { TEAM_MAX_MEMBERS } from "@/config/ideas";
import { formatWeekendDate } from "@/lib/format-date";
import { EMPTY_FILTERS } from "@/lib/ideas-filters";
import { createLogger } from "@/lib/logger";
import { getDeps } from "@/server/deps";
import { listOpenIdeas, type IdeaCard } from "@/server/queries/ideas";

/** How many open ideas the landing page strip shows. */
export const OPEN_IDEAS_COUNT = 3;

const log = createLogger("home");
const PROBLEM_LENGTH = 120;
const HEADING_ID = "open-ideas-heading";

/**
 * Compact idea card with an h3 title (the browse page's IdeaCard uses h2, which would
 * flatten the outline under this strip's h2 — same reason as LatestDemoCard).
 */
function OpenIdeaCard({ idea }: { idea: IdeaCard }) {
  const titleId = `open-idea-${idea.id}-title`;
  return (
    <li className="min-w-0">
      <article
        aria-labelledby={titleId}
        data-testid="open-idea"
        className="flex h-full min-w-0 flex-col gap-3 rounded-lg border border-line bg-surface p-4 shadow-card"
      >
        <p className="font-mono text-xs font-semibold uppercase tracking-widest text-ink-muted">
          Weekend of <time dateTime={idea.weekendDate.toISOString().slice(0, 10)}>{formatWeekendDate(idea.weekendDate)}</time>
        </p>
        <h3 id={titleId} className="text-base leading-snug [overflow-wrap:anywhere]">
          <Link href={`/ideas/${idea.id}`} className="text-ink">
            {idea.title}
          </Link>
        </h3>
        <p className="text-sm text-ink-muted [overflow-wrap:anywhere]">{excerpt(idea.problem, PROBLEM_LENGTH)}</p>
        <StackTags stack={idea.stack} label={`Stack for ${idea.title}`} />
        <p className="mt-auto text-sm">
          <span className="font-semibold">Open roles:</span>{" "}
          {idea.openRoles.length > 0 ? idea.openRoles.join(", ") : "none, the team is full"} ·{" "}
          {idea.memberCount} of {TEAM_MAX_MEMBERS}
        </p>
      </article>
    </li>
  );
}

function SectionShell({ children }: { children: ReactNode }) {
  return (
    <section aria-labelledby={HEADING_ID} className="space-y-4" data-testid="open-ideas">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={HEADING_ID} className="text-xl">
          Open ideas
        </h2>
        <Link href="/ideas" className="inline-flex min-h-11 items-center font-semibold">
          All open ideas
        </Link>
      </div>
      {children}
    </section>
  );
}

/**
 * "Open ideas" strip on the landing page: the first OPEN_IDEAS_COUNT ideas of the
 * unfiltered browse list (open idea, team still forming with an open role, weekend today
 * or later, soonest first), from the same query as /ideas. Empty and error states render in place; errors are logged on the server.
 */
export async function OpenIdeasSlot() {
  let ideas: IdeaCard[];
  try {
    ideas = (await listOpenIdeas(EMPTY_FILTERS, getDeps())).items.slice(0, OPEN_IDEAS_COUNT);
  } catch (error) {
    log.error("could not load the open ideas", { error });
    return (
      <SectionShell>
        <p role="alert" className="rounded-md border border-danger bg-danger-soft px-4 py-3 text-danger">
          We could not load the open ideas right now. <Link href="/ideas">Browse all ideas</Link>.
        </p>
      </SectionShell>
    );
  }

  return (
    <SectionShell>
      {ideas.length === 0 ? (
        <p className="rounded-lg border-2 border-dashed border-line px-4 py-8 text-center text-ink-muted">
          No open ideas right now. <Link href="/ideas/new">Post the first one</Link>.
        </p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {ideas.map((idea) => (
            <OpenIdeaCard key={idea.id} idea={idea} />
          ))}
        </ul>
      )}
    </SectionShell>
  );
}

/** Loading placeholder with the same heading, so the page does not jump. */
export function OpenIdeasSkeleton() {
  return (
    <section aria-labelledby={HEADING_ID} aria-busy="true" className="space-y-4">
      <h2 id={HEADING_ID} className="text-xl">
        Open ideas
      </h2>
      <p className="sr-only">Loading open ideas…</p>
      <div aria-hidden="true" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: OPEN_IDEAS_COUNT }, (_, i) => (
          <div key={i} className="h-56 animate-pulse rounded-lg bg-sunken" />
        ))}
      </div>
    </section>
  );
}
