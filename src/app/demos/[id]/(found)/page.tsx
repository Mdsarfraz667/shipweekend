import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { DemoMembers, ExternalLink, StackTags } from "@/components/demos/demo-parts";
import { formatWeekendDate } from "@/lib/format-date";
import { DemoScreenshot } from "@/components/demos/demo-screenshot";
import { DEMO_META_DESCRIPTION_LENGTH, isAllowedDemoUrl, truncateText } from "@/config/demos";
import { getDemoById } from "@/server/queries/demos";

/** One database read per request, shared by generateMetadata and the page. */
const loadDemo = cache(getDemoById);

export async function generateMetadata({ params }: PageProps<"/demos/[id]">): Promise<Metadata> {
  const demo = await loadDemo((await params).id);
  if (!demo) return { title: "Demo not found" };

  const description = truncateText(demo.description, DEMO_META_DESCRIPTION_LENGTH);
  const image = demo.screenshotUrl && isAllowedDemoUrl(demo.screenshotUrl) ? demo.screenshotUrl : null;
  const images = image ? [{ url: image, alt: `Screenshot of ${demo.title}` }] : undefined;
  return {
    title: demo.title,
    description,
    openGraph: { title: demo.title, description, type: "article", images },
    twitter: { card: image ? "summary_large_image" : "summary", title: demo.title, description, images },
  };
}

export default async function DemoDetailPage({ params }: PageProps<"/demos/[id]">) {
  const demo = await loadDemo((await params).id);
  if (!demo) notFound();

  return (
    <article className="space-y-8" aria-labelledby="demo-title">
      <nav aria-label="Breadcrumb" className="text-sm">
        <Link href="/demos">← All demos</Link>
      </nav>

      <header className="space-y-3">
        <p className="font-mono text-sm font-semibold uppercase tracking-widest text-accent-ink">
          Weekend of {formatWeekendDate(demo.weekendDate)}
        </p>
        <h1 id="demo-title" className="text-3xl [overflow-wrap:anywhere] sm:text-4xl">
          {demo.title}
        </h1>
        <StackTags stack={demo.stack} />
      </header>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-6">
          <DemoScreenshot src={demo.screenshotUrl} alt={`Screenshot of ${demo.title}`} className="shadow-raised" />
          <section aria-labelledby="about-heading" className="space-y-2">
            <h2 id="about-heading" className="text-xl">
              About the project
            </h2>
            <p className="whitespace-pre-line [overflow-wrap:anywhere]">{demo.description}</p>
          </section>
        </div>

        <aside className="min-w-0 space-y-6 rounded-lg border border-line bg-surface p-5 shadow-card">
          <div className="flex flex-wrap gap-2">
            <ExternalLink href={demo.liveUrl} variant="primary">
              Open live demo
            </ExternalLink>
            <ExternalLink href={demo.repoUrl}>View repository</ExternalLink>
          </div>
          <section aria-labelledby="team-heading" className="space-y-3">
            <h2 id="team-heading" className="text-lg">
              Team
            </h2>
            <DemoMembers members={demo.members} showRoles />
          </section>
          <p className="text-sm">
            <Link href={`/teams/${demo.teamId}`} className="font-semibold">
              Team page
            </Link>
          </p>
        </aside>
      </div>
    </article>
  );
}
