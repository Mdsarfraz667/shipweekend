import "server-only";
import { db } from "@/server/db";
import type { TeamStatusValue } from "@/server/services/demos";

/** Public data about a team member. Never includes email or gate data. */
export type DemoMember = {
  username: string | null;
  name: string | null;
  image: string | null;
  /** Role slot name, "Owner" for the idea owner, otherwise "Member". */
  role: string;
};

export type TeamDemoContext = {
  teamId: string;
  status: TeamStatusValue;
  weekendDate: Date;
  isMember: boolean;
  demo: {
    id: string;
    liveUrl: string;
    repoUrl: string;
    description: string;
    screenshotUrl: string | null;
    updatedAt: Date;
  } | null;
};

/** What DemoSection needs: team status, weekend, whether `userId` is a member, and the demo. */
export async function getTeamDemoContext(teamId: string, userId: string | null): Promise<TeamDemoContext | null> {
  const team = await db.team.findUnique({
    where: { id: teamId },
    select: {
      id: true,
      status: true,
      idea: { select: { weekendDate: true } },
      members: { where: { userId: userId ?? undefined }, select: { id: true }, take: 1 },
      demo: {
        select: { id: true, liveUrl: true, repoUrl: true, description: true, screenshotUrl: true, updatedAt: true },
      },
    },
  });
  if (!team) return null;
  return {
    teamId: team.id,
    status: team.status,
    weekendDate: team.idea.weekendDate,
    isMember: userId !== null && team.members.length > 0,
    demo: team.demo,
  };
}
