import Link from "next/link";
import type { ReactNode } from "react";
import { DemoScreenshot } from "@/components/demos";
import { formatWeekendDate } from "@/lib/format-date";
import { createLogger } from "@/lib/logger";
import { truncateText } from "@/config/demos";
import { getDemoGallery, type DemoView } from "@/server/queries/demos";

/** How many demos the landing page strip shows. */
export const LATEST_DEMOS_COUNT = 3;

const log = createLogger("home");
const DESCRIPTION_LENGTH = 120;
const HEADING_ID = "latest-demos-heading";

function LatestDemoCard({ demo }: { demo: DemoView }) {
  const titleId = `latest-demo-${demo.id}-title`;
  return (
    <li className="min-w-0">
      <article
        aria-labelledby={titleId}
        data-testid="latest-demo"
        className="flex h-full min-w-0 flex-col gap-3 rounded-lg border border-line bg-surface p-4 shadow-card"
      >
        <DemoScreenshot src={demo.screenshotUrl} alt={`Screenshot of ${demo.title}`} />
        <p className="font-mono text-xs font-semibold uppercase tracking-widest text-ink-muted">
          Weekend of {formatWeekendDate(demo.weekendDate)}
        </p>
        <h3 id={titleId} className="text-base leading-snug [overflow-wrap:anywhere]">
          <Link href={`/demos/${demo.id}`} className="text-ink">
            {demo.title}
          </Link>
        </h3>
        <p className="text-sm text-ink-muted [overflow-wrap:anywhere]">
          {truncateText(demo.description, DESCRIPTION_LENGTH)}
        </p>
      </article>
    </li>
  );
}

function SectionShell({ children }: { children: ReactNode }) {
  return (
    <section aria-labelledby={HEADING_ID} className="space-y-4" data-testid="latest-demos">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={HEADING_ID} className="text-xl">
          Latest demos
        </h2>
        <Link href="/demos" className="inline-flex min-h-11 items-center font-semibold">
          All shipped demos
        </Link>
      </div>
      {children}
    </section>
  );
}

/**
 * "Latest demos" strip on the landing page: up to three newest shipped demos
 * from the gallery query (public fields only). Empty and error states are
 * rendered in place so a failing query does not take the landing page down;
 * the error is logged on the server.
 */
export async function LatestDemos() {
  let demos: DemoView[];
  try {
    demos = (await getDemoGallery(1, LATEST_DEMOS_COUNT)).items;
  } catch (error) {
    log.error("could not load the latest demos", { error });
    return (
      <SectionShell>
        <p role="alert" className="rounded-md border border-danger bg-danger-soft px-4 py-3 text-danger">
          We could not load the latest demos right now. <Link href="/demos">Try the gallery</Link>.
        </p>
      </SectionShell>
    );
  }

  return (
    <SectionShell>
      {demos.length === 0 ? (
        <p className="rounded-lg border-2 border-dashed border-line px-4 py-8 text-center text-ink-muted">
          No demos yet. When a team ships its weekend project, it appears here.
        </p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {demos.map((demo) => (
            <LatestDemoCard key={demo.id} demo={demo} />
          ))}
        </ul>
      )}
    </SectionShell>
  );
}

/** Loading placeholder with the same heading, so the page does not jump. */
export function LatestDemosSkeleton() {
  return (
    <section aria-labelledby={HEADING_ID} aria-busy="true" className="space-y-4">
      <h2 id={HEADING_ID} className="text-xl">
        Latest demos
      </h2>
      <p className="sr-only">Loading the latest demos…</p>
      <div aria-hidden="true" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: LATEST_DEMOS_COUNT }, (_, i) => (
          <div key={i} className="h-64 animate-pulse rounded-lg bg-sunken" />
        ))}
      </div>
    </section>
  );
}
