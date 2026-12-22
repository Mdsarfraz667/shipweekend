import { DemoSection } from "@/components/demos";

/**
 * Demo block of the team page (feature 8).
 *
 * Contract: receives `{ teamId }`, loads what it needs itself, and returns either
 * null (unknown team) or a complete `<section>` with its own "Demo" h2. The form
 * is shown only to members of a STARTED/SHIPPED team before the weekend closes;
 * submitDemo re-checks all of that on the server.
 */
export async function DemoSlot({ teamId }: { teamId: string }) {
  return <DemoSection teamId={teamId} />;
}
