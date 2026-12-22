import type { Metadata } from "next";
import { IdeaCard } from "@/components/ideas/idea-card";
import { IdeasFilterForm } from "@/components/ideas/ideas-filter-form";
import { ButtonLink, EmptyState, Pagination } from "@/components/ui";
import { hasActiveFilters, ideasHref, parseIdeaFilters } from "@/lib/ideas-filters";
import { getDeps } from "@/server/deps";
import { listOpenIdeas } from "@/server/queries/ideas";

export const metadata: Metadata = { title: "Browse ideas" };

export default async function IdeasPage({ searchParams }: PageProps<"/ideas">) {
  const filters = parseIdeaFilters(await searchParams);
  const result = await listOpenIdeas(filters, getDeps());
  const filtered = hasActiveFilters(filters);
  const noun = result.total === 1 ? "idea" : "ideas";
  const verb = result.total === 1 ? "matches" : "match";
  const countText = filtered ? `${result.total} ${noun} ${verb} your filters` : `${result.total} open ${noun}`;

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

      <p role="status" className="font-semibold" data-testid="ideas-count">
        {countText}
        {result.totalPages > 1 ? ` · page ${result.page} of ${result.totalPages}` : null}
      </p>

      {result.items.length === 0 ? (
        filtered ? (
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
              <IdeaCard idea={idea} />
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
