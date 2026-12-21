import Link from "next/link";
import { Avatar } from "@/components/layout/avatar";
import { Badge } from "@/components/ui";
import { TEAM_LIMITS } from "@/config/teams";
import type { TeamPageMember } from "@/server/queries/teams";
import { displayName } from "./format";

type MembersListProps = { members: TeamPageMember[]; memberCount: number };

export function MembersList({ members, memberCount }: MembersListProps) {
  return (
    <section aria-labelledby="members-heading" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="members-heading" className="text-xl">
          Members
        </h2>
        <p className="font-mono text-sm text-ink-muted">
          {memberCount} of {TEAM_LIMITS.maxMembers}
        </p>
      </div>
      <ul className="space-y-2">
        {members.map((member) => {
          const name = displayName(member);
          return (
            <li key={member.id} className="flex items-center gap-3">
              <Avatar name={name} image={member.image} size={36} />
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 font-semibold">
                  {member.username ? (
                    <Link href={`/u/${member.username}`} className="break-all">
                      {name}
                    </Link>
                  ) : (
                    <span className="break-all">{name}</span>
                  )}
                  {member.isOwner ? <Badge tone="accent">Owner</Badge> : null}
                </p>
                <p className="text-sm text-ink-muted">{member.roleName ?? "Idea owner"}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
