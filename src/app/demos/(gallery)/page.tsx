import type { Metadata } from "next";
import { DemoCard } from "@/components/demos/demo-card";
import { ButtonLink, EmptyState, Pagination } from "@/components/ui";
import { parsePageParam } from "@/config/demos";
import { getDemoGallery } from "@/server/queries/demos";

const TITLE = "Shipped demos";
const DESCRIPTION = "Projects teams built and shipped in one weekend on ShipWeekend: live demos, repositories and the people behind them.";

export async function generateMetadata({ searchParams }: PageProps<"/demos">): Promise<Metadata> {
  const page = parsePageParam((await searchParams).page);
  const title = page > 1 ? `${TITLE} (page ${page})` : TITLE;
  return {
    title,
    description: DESCRIPTION,
    openGraph: { title, description: DESCRIPTION, type: "website" },
    twitter: { card: "summary", title, description: DESCRIPTION },
  };
}

export default async function DemosPage({ searchParams }: PageProps<"/demos">) {
  const page = parsePageParam((await searchParams).page);
  const gallery = await getDemoGallery(page);

  return (
    <div className="space-y-8">
      <header className="space-y-2">
        <p className="font-mono text-sm font-semibold uppercase tracking-widest text-accent-ink">Proof of work</p>
        <h1 className="text-3xl sm:text-4xl">{TITLE}</h1>
        <p className="max-w-2xl text-ink-muted">
          Every project here was built by a team of up to four in a single weekend. Newest first.
        </p>
      </header>

      {gallery.items.length === 0 ? (
        gallery.total === 0 ? (
          <EmptyState
            title="No demos yet"
            description="When a team ships its weekend project, the demo appears here."
            action={<ButtonLink href="/ideas">Browse ideas</ButtonLink>}
          />
        ) : (
          <EmptyState
            title="No demos on this page"
            description={`There are ${gallery.total} demos across ${gallery.totalPages} page${gallery.totalPages === 1 ? "" : "s"}.`}
            action={<ButtonLink href="/demos">Back to the first page</ButtonLink>}
          />
        )
      ) : (
        <>
          <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3" aria-label="Demos">
            {gallery.items.map((demo) => (
              <li key={demo.id} className="flex">
                <DemoCard demo={demo} />
              </li>
            ))}
          </ul>
          <Pagination
            page={gallery.page}
            totalPages={gallery.totalPages}
            hrefFor={(p) => (p === 1 ? "/demos" : `/demos?page=${p}`)}
            label="Demo pages"
          />
        </>
      )}
    </div>
  );
}
