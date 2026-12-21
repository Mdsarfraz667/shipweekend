import { EmptyState } from "@/components/ui";

type ShippedProjectsProps = { displayName: string };

/** Shipped projects on a public profile. The gallery feature (9) fills this in. */
export function ShippedProjects({ displayName }: ShippedProjectsProps) {
  return (
    <section aria-labelledby="shipped-projects-heading" className="space-y-3">
      <h2 id="shipped-projects-heading" className="text-xl">
        Shipped projects
      </h2>
      <EmptyState
        title="No shipped projects yet"
        description={`When ${displayName} ships a weekend project with a team, it appears here.`}
      />
    </section>
  );
}
