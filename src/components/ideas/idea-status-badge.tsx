import { Badge } from "@/components/ui";

export function IdeaStatusBadge({ status }: { status: "OPEN" | "CLOSED" }) {
  return status === "OPEN" ? <Badge tone="success">Open</Badge> : <Badge tone="neutral">Closed</Badge>;
}
