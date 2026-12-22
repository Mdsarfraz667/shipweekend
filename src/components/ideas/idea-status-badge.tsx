import { Badge } from "@/components/ui";
import { AVAILABILITY_LABEL, AVAILABILITY_TONE, type IdeaAvailability } from "@/lib/idea-availability";

/** "Open" only while the idea takes join requests; otherwise the team's real state. */
export function IdeaStatusBadge({ availability }: { availability: IdeaAvailability }) {
  return (
    <Badge tone={AVAILABILITY_TONE[availability]} data-testid="idea-status">
      <span className="sr-only">Status: </span>
      {AVAILABILITY_LABEL[availability]}
    </Badge>
  );
}
