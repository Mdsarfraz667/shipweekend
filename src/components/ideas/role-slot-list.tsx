import Link from "next/link";
import { Badge } from "@/components/ui";

export type RoleSlotView = {
  id: string;
  name: string;
  member: { user: { username: string | null; name: string | null } } | null;
};

/** Each role slot marked Open or Filled (with the member's name). */
export function RoleSlotList({ slots }: { slots: RoleSlotView[] }) {
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
      {slots.map((slot) => {
        const user = slot.member?.user;
        const who = user?.name ?? user?.username ?? "A member";
        return (
          <li key={slot.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <span className="font-semibold">{slot.name}</span>
            {slot.member ? (
              <span className="flex flex-wrap items-center gap-2">
                <Badge tone="neutral">Filled</Badge>
                {user?.username ? <Link href={`/u/${encodeURIComponent(user.username)}`}>{who}</Link> : <span>{who}</span>}
              </span>
            ) : (
              <Badge tone="success">Open</Badge>
            )}
          </li>
        );
      })}
    </ul>
  );
}
