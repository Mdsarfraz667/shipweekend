import Link from "next/link";
import { TEAM_MAX_MEMBERS } from "@/config/ideas";

type TeamSummaryProps = { team: { id: string; memberCount: number } | null };

/** "n of 4 members" and the link to the team page. */
export function TeamSummary({ team }: TeamSummaryProps) {
  if (!team) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <span>
        <strong>{team.memberCount}</strong> of {TEAM_MAX_MEMBERS} members
      </span>
      <Link href={`/teams/${team.id}`}>View team page</Link>
    </p>
  );
}
