import Link from "next/link";
import { getShippedProjectsForUser, type ShippedProject } from "@/server/queries/demos";
import { ExternalLink, StackTags } from "./demo-parts";
import { formatWeekendDate } from "@/lib/format-date";

/** Presentational list of a user's shipped projects (for the public profile). */
export function ShippedProjectsList({ projects }: { projects: ShippedProject[] }) {
  if (projects.length === 0) {
    return (
      <p className="rounded-lg border-2 border-dashed border-line px-4 py-6 text-center text-ink-muted">
        No shipped projects yet
      </p>
    );
  }
  return (
    <ul className="space-y-3" data-testid="shipped-projects">
      {projects.map((project) => (
        <li key={project.demoId} className="rounded-lg border border-line bg-surface p-4 shadow-card">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h3 className="text-base">
              <Link href={`/demos/${project.demoId}`}>{project.title}</Link>
            </h3>
            <p className="font-mono text-xs text-ink-muted">{formatWeekendDate(project.weekendDate)}</p>
          </div>
          <p className="mt-1 text-sm text-ink-muted">Role: {project.role}</p>
          <div className="mt-3">
            <StackTags stack={project.stack} />
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <ExternalLink href={project.liveUrl}>Live demo</ExternalLink>
            <ExternalLink href={project.repoUrl}>Repository</ExternalLink>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Loads and renders the shipped projects of `userId`, with an h2 heading. */
export async function ShippedProjects({ userId }: { userId: string }) {
  const projects = await getShippedProjectsForUser(userId);
  return (
    <section aria-labelledby="shipped-projects-heading" className="space-y-3">
      <h2 id="shipped-projects-heading" className="text-xl">
        Shipped projects
      </h2>
      <ShippedProjectsList projects={projects} />
    </section>
  );
}
