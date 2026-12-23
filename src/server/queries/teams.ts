import "server-only";
import { TEAM_LIMITS } from "@/config/teams";
import type { TeamStatus } from "@/generated/prisma/client";
import { demoDeadlineSentence, weekendCountdown, type WeekendCountdown } from "@/lib/countdown";
import { isWeekendOver } from "@/lib/dates";
import { isPlausibleId } from "@/lib/record-id";
import { teamDisplayStatus, type TeamDisplayStatus } from "@/lib/team-phase";
import { db } from "@/server/db";
import type { Deps } from "@/server/deps";

export type TeamPageUser = {
  id: string;
  username: string | null;
  name: string | null;
  image: string | null;
};

export type TeamPageMember = TeamPageUser & {
  isOwner: boolean;
  /** Role slot name; null for the owner (who has no slot). */
  roleName: string | null;
};

export type TeamPageTask = {
  id: string;
  title: string;
  done: boolean;
  createdAt: Date;
  assignee: TeamPageUser | null;
};

export type TeamPageUpdate = {
  id: string;
  body: string;
  createdAt: Date;
  author: TeamPageUser;
};

export type TeamPage = {
  team: {
    id: string;
    goal: string | null;
    repoUrl: string | null;
    /** Team members only: always null for anyone else, whatever is stored. */
    chatUrl: string | null;
    status: TeamStatus;
    /** What the status badge says; "WEEKEND_OVER" for a team whose weekend closed without shipping. */
    displayStatus: TeamDisplayStatus;
    /** True from Monday 00:00 UTC after the weekend: tasks and updates are read-only. */
    weekendOver: boolean;
    memberCount: number;
    startedAt: Date | null;
    shippedAt: Date | null;
    /** Where the weekend is in plain words (F-15), from the same clock as `weekendOver`. */
    countdown: WeekendCountdown;
    /** "Demo due in …" for a STARTED team with no demo while the weekend is open; otherwise null. */
    demoDue: string | null;
  };
  idea: { id: string; title: string; stack: string[]; weekendDate: Date };
  members: TeamPageMember[];
  tasks: TeamPageTask[];
  /** Newest first, at most TEAM_LIMITS.updatesShown. */
  updates: TeamPageUpdate[];
  demo: { id: string; liveUrl: string; repoUrl: string; description: string } | null;
  viewer: { isSignedIn: boolean; isMember: boolean; isOwner: boolean };
};

/** Public user fields only: never email, tokens or gate data. */
const publicUser = { id: true, username: true, name: true, image: true } as const;

/** A cheap check that runs before the team page streams. Teams are public, so it needs no viewer. */
export async function teamExists(teamId: string): Promise<boolean> {
  if (!isPlausibleId(teamId)) return false;
  return (await db.team.findUnique({ where: { id: teamId }, select: { id: true } })) !== null;
}

/**
 * Everything the team page shows. `viewerId` null = signed out.
 * Returns null for an unknown team id. The chat link is private to members: it is
 * left out of the result (not just hidden) for everyone else.
 */
export async function getTeamPage(
  teamId: string,
  viewerId: string | null,
  deps: Pick<Deps, "now">,
): Promise<TeamPage | null> {
  if (!isPlausibleId(teamId)) return null;
  const team = await db.team.findUnique({
    where: { id: teamId },
    select: {
      id: true,
      goal: true,
      repoUrl: true,
      chatUrl: true,
      status: true,
      memberCount: true,
      startedAt: true,
      shippedAt: true,
      idea: { select: { id: true, title: true, stack: true, weekendDate: true } },
      members: {
        orderBy: [{ isOwner: "desc" }, { joinedAt: "asc" }],
        select: { isOwner: true, user: { select: publicUser }, roleSlot: { select: { name: true } } },
      },
      tasks: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: TEAM_LIMITS.tasksShown,
        select: { id: true, title: true, done: true, createdAt: true, assignee: { select: publicUser } },
      },
      progressUpdates: {
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: TEAM_LIMITS.updatesShown,
        select: { id: true, body: true, createdAt: true, author: { select: publicUser } },
      },
      demo: { select: { id: true, liveUrl: true, repoUrl: true, description: true } },
    },
  });
  if (!team) return null;

  const members: TeamPageMember[] = team.members.map((m) => ({
    ...m.user,
    isOwner: m.isOwner,
    roleName: m.roleSlot?.name ?? null,
  }));
  const viewerMember = viewerId ? members.find((m) => m.id === viewerId) : undefined;
  const now = deps.now();
  const weekendOver = isWeekendOver(team.idea.weekendDate, now);
  const demoDue = team.status === "STARTED" && team.demo === null ? demoDeadlineSentence(team.idea.weekendDate, now) : null;

  return {
    team: {
      id: team.id,
      goal: team.goal,
      repoUrl: team.repoUrl,
      chatUrl: viewerMember ? team.chatUrl : null,
      status: team.status,
      displayStatus: teamDisplayStatus(team.status, weekendOver),
      weekendOver,
      memberCount: team.memberCount,
      startedAt: team.startedAt,
      shippedAt: team.shippedAt,
      countdown: weekendCountdown(team.idea.weekendDate, now),
      demoDue,
    },
    idea: team.idea,
    members,
    tasks: team.tasks,
    updates: team.progressUpdates,
    demo: team.demo,
    viewer: {
      isSignedIn: viewerId !== null,
      isMember: viewerMember !== undefined,
      isOwner: viewerMember?.isOwner === true,
    },
  };
}
