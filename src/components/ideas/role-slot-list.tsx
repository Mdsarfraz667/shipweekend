import Link from "next/link";
import { Badge } from "@/components/ui";

export type RoleSlotView = {
  id: string;
  name: string;
  member: { user: { username: string | null; name: string | null } } | null;
};

/**
 * Each role slot marked Filled (with the member's name) or, when unfilled, "Open"
 * while the idea takes requests and "Closed" otherwise (closed idea, team started).
 */
export function RoleSlotList({ slots, acceptingRequests }: { slots: RoleSlotView[]; acceptingRequests: boolean }) {
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
      {slots.map((slot) => {
        const user = slot.member?.user;
        const who = user?.name ?? user?.username ?? "A member";
        return (
          <li key={slot.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{slot.name}</span>
            {slot.member ? (
              <span className="flex min-w-0 flex-wrap items-center gap-2 [overflow-wrap:anywhere]">
                <Badge tone="neutral">Filled</Badge>
                {user?.username ? <Link href={`/u/${encodeURIComponent(user.username)}`}>{who}</Link> : <span>{who}</span>}
              </span>
            ) : (
              <Badge tone={acceptingRequests ? "success" : "neutral"}>{acceptingRequests ? "Open" : "Closed"}</Badge>
            )}
          </li>
        );
      })}
    </ul>
  );
}
