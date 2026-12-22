import { ParticipationSection } from "@/components/participation";

/**
 * Participation block of the team page (feature 10).
 *
 * Contract: receives `{ teamId }`, loads what it needs itself, and returns either
 * null (non-member, signed out or unknown team) or a complete `<section>` with its
 * own "Who took part?" h2. confirmParticipation enforces every rule on the server.
 */
export async function ParticipationSlot({ teamId }: { teamId: string }) {
  return <ParticipationSection teamId={teamId} />;
}
