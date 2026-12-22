import { ShippedProjects as ShippedProjectsSection } from "@/components/demos";

/**
 * Shipped projects on a public profile (feature 9). `userId` is only used on the
 * server to load the list; it is never passed to a client component.
 */
export function ShippedProjects({ userId }: { userId: string }) {
  return <ShippedProjectsSection userId={userId} />;
}
