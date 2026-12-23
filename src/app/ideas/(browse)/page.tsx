import type { Metadata } from "next";
import { IdeaCard } from "@/components/ideas/idea-card";
import { IdeasFilterForm } from "@/components/ideas/ideas-filter-form";
import { CompleteProfileForFit } from "@/components/matching/fit-summary";
import { ButtonLink, EmptyState, Pagination } from "@/components/ui";
import { hasActiveFilters, hasNonSearchFilters, ideasHref, parseIdeaFilters, type IdeaFilters } from "@/lib/ideas-filters";
import { getCurrentUser } from "@/server/auth/session";
import { getDeps } from "@/server/deps";
import { listOpenIdeas } from "@/server/queries/ideas";
import { getBrowseFits } from "@/server/queries/matching";

export const metadata: Metadata = { title: "Browse ideas" };

/** "3 open ideas matching “invoice”", "1 idea matches your filters", "12 open ideas". Plain text, never HTML. */
function countLine(filters: IdeaFilters, total: number): string {
  const noun = total === 1 ? "idea" : "ideas";
  if (filters.q) {
    const rest = hasNonSearchFilters(filters) ? " and your filters" : "";
    return `${total} open ${noun} matching “${filters.q}”${rest}`;
  }
  if (hasNonSearchFilters(filters)) return `${total} ${noun} ${total === 1 ? "matches" : "match"} your filters`;
  return `${total} open ${noun}`;
}

/** Nothing matched a search: offer to drop only the search, or everything. */
function NoSearchResults({ filters }: { filters: IdeaFilters }) {
  const otherFilters = hasNonSearchFilters(filters);
  return (
    <EmptyState
      title={`Nothing matched “${filters.q}”`}
      description={
        otherFilters
          ? "Try fewer or different words, clear the search to keep your other filters, or clear everything."
          : "Try fewer or different words, or clear the search to see every open idea."
      }
      action={
        <div className="flex flex-wrap justify-center gap-3">
          <ButtonLink href={ideasHref({ ...filters, q: null })} variant="secondary">
            Clear search
          </ButtonLink>
          {otherFilters ? (
            <ButtonLink href="/ideas" variant="secondary">
              Clear filters
            </ButtonLink>
          ) : null}
        </div>
      }
    />
  );
}

export default async function IdeasPage({ searchParams }: PageProps<"/ideas">) {
  const filters = parseIdeaFilters(await searchParams);
  // One instant for the whole page: the list query and every card's countdown agree.
  const deps = getDeps();
  const now = deps.now();
  const [result, viewer] = await Promise.all([listOpenIdeas(filters, { ...deps, now: () => now }), getCurrentUser()]);
  const fits = await getBrowseFits(viewer?.id ?? null, result.items);
  const filtered = hasActiveFilters(filters);
  const countText = countLine(filters, result.total);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl">Ideas</h1>
          <p className="mt-1 text-ink-muted">Open ideas looking for teammates, soonest weekend first.</p>
        </div>
        <ButtonLink href="/ideas/new">Post an idea</ButtonLink>
      </div>

      <IdeasFilterForm key={ideasHref(filters)} filters={filters} />

      <p role="status" className="font-semibold [overflow-wrap:anywhere]" data-testid="ideas-count">
        {countText}
        {result.totalPages > 1 ? ` · page ${result.page} of ${result.totalPages}` : null}
      </p>

      {fits.status === "incomplete" && result.items.length > 0 ? (
        <CompleteProfileForFit returnTo={ideasHref(filters, result.page)} />
      ) : null}

      {result.items.length === 0 ? (
        filters.q ? (
          <NoSearchResults filters={filters} />
        ) : filtered ? (
          <EmptyState
            title="No ideas match these filters"
            description="Try a different skill or role, widen the dates, or clear the filters."
            action={<ButtonLink href="/ideas" variant="secondary">Clear filters</ButtonLink>}
          />
        ) : (
          <EmptyState
            title="No open ideas yet"
            description="Be the first: post an idea and find three teammates for an upcoming weekend."
            action={<ButtonLink href="/ideas/new">Post an idea</ButtonLink>}
          />
        )
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {result.items.map((idea) => (
            <li key={idea.id}>
              <IdeaCard idea={idea} now={now} fit={fits.status === "ready" ? (fits.byIdea[idea.id] ?? null) : null} />
            </li>
          ))}
        </ul>
      )}

      <Pagination
        page={result.page}
        totalPages={result.totalPages}
        hrefFor={(p) => ideasHref(filters, p)}
        label="Idea pages"
      />
    </div>
  );
}
