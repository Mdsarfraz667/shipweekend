import { ReliabilityCard } from "@/components/participation";

/**
 * Reliability score on a public profile (feature 10). `userId` stays on the
 * server; the card is a server component and renders plain HTML.
 */
export function Reliability({ userId }: { userId: string }) {
  return <ReliabilityCard userId={userId} />;
}
