import Link from "next/link";
import { EmptyState } from "@/components/ui";
import { getCurrentUser } from "@/server/auth/session";
import { getDeps } from "@/server/deps";
import { getTeamDemoContext, type TeamDemoContext } from "@/server/queries/demos";
import { demoEditability } from "@/server/services/demos";
import { ExternalLink } from "./demo-parts";
import { DemoForm } from "./demo-form";
import { DemoScreenshot } from "./demo-screenshot";

type DemoSectionProps = { teamId: string };

const HEADING_ID = "team-demo-heading";

/**
 * The demo block of the team page (/teams/[id]). Reads the current user, the
 * team and its demo itself, so the page only passes `teamId`.
 *
 * - member of a STARTED/SHIPPED team before Monday 00:00 UTC → submit/edit form
 * - otherwise → read-only summary when a demo exists, with a short reason for members
 * - no demo and nothing to do → small empty state
 * Renders nothing when the team does not exist (the page handles notFound).
 */
export async function DemoSection({ teamId }: DemoSectionProps) {
  const user = await getCurrentUser();
  const context = await getTeamDemoContext(teamId, user?.id ?? null);
  if (!context) return null;

  const editability = demoEditability({
    isMember: context.isMember,
    status: context.status,
    weekendDate: context.weekendDate,
    now: getDeps().now(),
  });

  return (
    <section aria-labelledby={HEADING_ID} className="space-y-4" data-testid="demo-section">
      <h2 id={HEADING_ID} className="text-xl">
        Demo
      </h2>
      <DemoSectionBody context={context} editability={editability} />
    </section>
  );
}

function DemoSectionBody({
  context,
  editability,
}: {
  context: TeamDemoContext;
  editability: ReturnType<typeof demoEditability>;
}) {
  const { demo } = context;

  if (editability === "edit") {
    return (
      <DemoForm
        teamId={context.teamId}
        demoId={demo?.id}
        initial={
          demo
            ? {
                liveUrl: demo.liveUrl,
                repoUrl: demo.repoUrl,
                description: demo.description,
                screenshotUrl: demo.screenshotUrl ?? "",
              }
            : undefined
        }
      />
    );
  }

  const reason = REASONS[editability];
  return (
    <div className="space-y-4">
      {reason ? <p className="text-sm text-ink-muted">{reason}</p> : null}
      {demo ? (
        <DemoSummary demo={demo} />
      ) : editability === "not-member" ? (
        <EmptyState headingLevel={3} title="No demo yet" description="The team has not published a demo." className="py-8" />
      ) : null}
    </div>
  );
}

const REASONS: Record<Exclude<ReturnType<typeof demoEditability>, "edit">, string | null> = {
  "not-member": null,
  "not-started": "The demo can be submitted once the team has started.",
  closed: "The weekend has closed (Monday 00:00 UTC), so the demo can no longer be submitted or edited.",
};

function DemoSummary({ demo }: { demo: NonNullable<TeamDemoContext["demo"]> }) {
  return (
    <div className="grid gap-4 sm:grid-cols-[minmax(0,16rem)_1fr]">
      <DemoScreenshot src={demo.screenshotUrl} alt="Screenshot of the team's demo" />
      <div className="space-y-3">
        <p className="whitespace-pre-line [overflow-wrap:anywhere]">{demo.description}</p>
        <div className="flex flex-wrap items-center gap-2">
          <ExternalLink href={demo.liveUrl} variant="primary">
            Live demo
          </ExternalLink>
          <ExternalLink href={demo.repoUrl}>Repository</ExternalLink>
          <Link href={`/demos/${demo.id}`} className="inline-flex min-h-11 items-center px-2 font-semibold">
            Demo page
          </Link>
        </div>
      </div>
    </div>
  );
}
