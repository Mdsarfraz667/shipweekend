import Link from "next/link";
import { truncateText } from "@/config/demos";
import type { DemoView } from "@/server/queries/demos";
import { DemoMembers, ExternalLink, StackTags } from "./demo-parts";
import { formatWeekendDate } from "@/lib/format-date";
import { DemoScreenshot } from "./demo-screenshot";

const CARD_DESCRIPTION_LENGTH = 180;

/** One gallery card: screenshot, title, stack, members, links. */
export function DemoCard({ demo }: { demo: DemoView }) {
  const headingId = `demo-${demo.id}-title`;
  return (
    <article
      aria-labelledby={headingId}
      data-testid="demo-card"
      className="flex w-full min-w-0 flex-col gap-4 rounded-lg border border-line bg-surface p-4 shadow-card transition-shadow hover:shadow-raised"
    >
      <DemoScreenshot src={demo.screenshotUrl} alt={`Screenshot of ${demo.title}`} />
      <div className="space-y-2">
        <p className="font-mono text-xs font-semibold uppercase tracking-widest text-ink-muted">
          Weekend of {formatWeekendDate(demo.weekendDate)}
        </p>
        <h2 id={headingId} className="text-lg leading-snug [overflow-wrap:anywhere]">
          <Link href={`/demos/${demo.id}`} className="text-ink no-underline hover:underline">
            {demo.title}
          </Link>
        </h2>
        <p className="text-sm text-ink-muted [overflow-wrap:anywhere]">
          {truncateText(demo.description, CARD_DESCRIPTION_LENGTH)}
        </p>
      </div>
      <StackTags stack={demo.stack} />
      <div className="space-y-1">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">Team</h3>
        <DemoMembers members={demo.members} />
      </div>
      <div className="mt-auto flex flex-wrap gap-2 pt-2">
        <ExternalLink href={demo.liveUrl} variant="primary">
          Live demo
        </ExternalLink>
        <ExternalLink href={demo.repoUrl}>Repository</ExternalLink>
        <Link
          href={`/demos/${demo.id}`}
          className="inline-flex min-h-11 items-center px-2 text-sm font-semibold"
          aria-label={`Details for ${demo.title}`}
        >
          Details
        </Link>
      </div>
    </article>
  );
}
