import "server-only";
import { DASHBOARD_LIMITS } from "@/config/dashboard";
import { TEAM_MAX_MEMBERS } from "@/config/ideas";
import { isWeekendOver } from "@/lib/dates";
import { ideaAvailability, type IdeaAvailability } from "@/lib/idea-availability";
import type { MatchResult } from "@/lib/matching";
import { isMissed } from "@/lib/missed-weekend";
import { nextStep, type NextStep } from "@/lib/next-step";
import { teamDisplayStatus, type TeamDisplayStatus } from "@/lib/team-phase";
import { db } from "@/server/db";
import type { Deps } from "@/server/deps";
import { getPendingRequesterFits } from "@/server/queries/matching";

/*
 * The owner dashboard (/dashboard, docs/FEATURES.md F-14). Read-only: every query is
 * filtered by the signed-in viewer's id, passed in from the session by the page, never
 * from the URL. State words come from ideaAvailability / teamDisplayStatus so the
 * dashboard never disagrees with the idea and team pages. Only public fields of other
 * users are selected (name, username, avatar): no email, gate data or chat links.
 * Fixed number of queries whatever the list sizes (counts via _count / groupBy).
 */

/** A capped list: the rows shown and how many more exist beyond the cap. */
export type Capped<T> = { items: T[]; more: number };

export type DashboardPendingRequest = {
  id: string;
  message: string | null;
  createdAt: Date;
  roleName: string;
  idea: { id: string; title: string };
  requester: { name: string | null; username: string | null; image: string | null };
  /** Why the requester fits the role, worded for the owner (F-12). */
  fit: MatchResult | null;
};

export type DashboardIdea = {
  id: string;
  title: string;
  weekendDate: Date;
  availability: IdeaAvailability;
  teamId: string | null;
  memberCount: number;
  maxMembers: number;
  pendingCount: number;
  /** F-18: the weekend passed and the team never started, so the owner can move it. */
  canReschedule: boolean;
};

export type DashboardTeam = {
  id: string;
  idea: { id: string; title: string; weekendDate: Date };
  isOwner: boolean;
  /** "Owner" for the owner, else the role slot they hold. */
  roleName: string;
  displayStatus: TeamDisplayStatus;
  goal: string | null;
  memberCount: number;
  tasksDone: number;
  tasksTotal: number;
  hasDemo: boolean;
  next: NextStep;
};

export type DashboardOwnRequest = {
  id: string;
  createdAt: Date;
  roleName: string;
  idea: { id: string; title: string; weekendDate: Date };
};

export type Dashboard = {
  pendingRequests: Capped<DashboardPendingRequest>;
  ideas: Capped<DashboardIdea>;
  teams: Capped<DashboardTeam>;
  ownRequests: Capped<DashboardOwnRequest>;
};

const PUBLIC_USER = { name: true, username: true, image: true } as const;

function capped<T>(items: T[], total: number): Capped<T> {
  return { items, more: Math.max(0, total - items.length) };
}

async function loadPendingRequests(viewerId: string): Promise<Capped<DashboardPendingRequest>> {
  const where = { status: "PENDING" as const, idea: { ownerId: viewerId } };
  const [rows, total] = await Promise.all([
    db.joinRequest.findMany({
      where,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: DASHBOARD_LIMITS.pendingRequests,
      select: {
        id: true,
        message: true,
        createdAt: true,
        roleSlot: { select: { name: true } },
        idea: { select: { id: true, title: true } },
        user: { select: PUBLIC_USER },
      },
    }),
    db.joinRequest.count({ where }),
  ]);
  const fits = await getPendingRequesterFits(
    viewerId,
    rows.map((row) => row.id),
  );
  const items = rows.map((row) => ({
    id: row.id,
    message: row.message,
    createdAt: row.createdAt,
    roleName: row.roleSlot.name,
    idea: row.idea,
    requester: row.user,
    fit: fits[row.id] ?? null,
  }));
  return capped(items, total);
}

async function loadIdeas(viewerId: string, now: Date): Promise<Capped<DashboardIdea>> {
  const where = { ownerId: viewerId };
  const [rows, total] = await Promise.all([
    db.idea.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: DASHBOARD_LIMITS.ideas,
      select: {
        id: true,
        title: true,
        weekendDate: true,
        status: true,
        team: { select: { id: true, status: true, memberCount: true } },
        _count: {
          select: {
            joinRequests: { where: { status: "PENDING" } },
            roleSlots: { where: { member: { is: null } } },
          },
        },
      },
    }),
    db.idea.count({ where }),
  ]);
  const items = rows.map((row) => ({
    id: row.id,
    title: row.title,
    weekendDate: row.weekendDate,
    availability: ideaAvailability(
      { status: row.status, weekendDate: row.weekendDate, team: row.team, openSlots: row._count.roleSlots },
      now,
    ),
    teamId: row.team?.id ?? null,
    memberCount: row.team?.memberCount ?? 1,
    maxMembers: TEAM_MAX_MEMBERS,
    pendingCount: row._count.joinRequests,
    canReschedule: isMissed({ status: row.status, weekendDate: row.weekendDate, teamStatus: row.team?.status ?? null }, now),
  }));
  return capped(items, total);
}

/** Done / total tasks per team, one grouped query. */
async function taskCounts(teamIds: string[]): Promise<Map<string, { done: number; total: number }>> {
  const counts = new Map<string, { done: number; total: number }>();
  if (teamIds.length === 0) return counts;
  const groups = await db.task.groupBy({
    by: ["teamId", "done"],
    where: { teamId: { in: teamIds } },
    _count: { _all: true },
  });
  for (const group of groups) {
    const current = counts.get(group.teamId) ?? { done: 0, total: 0 };
    counts.set(group.teamId, {
      done: current.done + (group.done ? group._count._all : 0),
      total: current.total + group._count._all,
    });
  }
  return counts;
}

async function loadTeams(viewerId: string, deps: Pick<Deps, "now">): Promise<Capped<DashboardTeam>> {
  const where = { userId: viewerId };
  const [rows, total] = await Promise.all([
    db.teamMember.findMany({
      where,
      orderBy: [{ joinedAt: "desc" }, { id: "desc" }],
      take: DASHBOARD_LIMITS.teams,
      select: {
        isOwner: true,
        roleSlot: { select: { name: true } },
        team: {
          select: {
            id: true,
            status: true,
            goal: true,
            memberCount: true,
            idea: { select: { id: true, title: true, weekendDate: true, status: true } },
            demo: { select: { id: true } },
            // The viewer's own "took part?" answers on this team.
            _count: { select: { confirmations: { where: { confirmerId: viewerId } } } },
          },
        },
      },
    }),
    db.teamMember.count({ where }),
  ]);
  const tasks = await taskCounts(rows.map((row) => row.team.id));
  const now = deps.now();

  const items = rows.map(({ isOwner, roleSlot, team }) => {
    const hasDemo = team.demo !== null;
    const teammates = Math.max(0, team.memberCount - 1);
    const counts = tasks.get(team.id) ?? { done: 0, total: 0 };
    return {
      id: team.id,
      idea: { id: team.idea.id, title: team.idea.title, weekendDate: team.idea.weekendDate },
      isOwner,
      roleName: isOwner ? "Owner" : (roleSlot?.name ?? "Member"),
      displayStatus: teamDisplayStatus(team.status, isWeekendOver(team.idea.weekendDate, now)),
      goal: team.goal,
      memberCount: team.memberCount,
      tasksDone: counts.done,
      tasksTotal: counts.total,
      hasDemo,
      next: nextStep(
        {
          teamId: team.id,
          ideaId: team.idea.id,
          ideaOpen: team.idea.status === "OPEN",
          status: team.status,
          hasGoal: Boolean(team.goal),
          hasDemo,
          weekendDate: team.idea.weekendDate,
          isOwner,
          unansweredConfirmations: Math.max(0, teammates - team._count.confirmations),
        },
        deps,
      ),
    };
  });
  return capped(items, total);
}

async function loadOwnRequests(viewerId: string): Promise<Capped<DashboardOwnRequest>> {
  const where = { userId: viewerId, status: "PENDING" as const };
  const [rows, total] = await Promise.all([
    db.joinRequest.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: DASHBOARD_LIMITS.ownRequests,
      select: {
        id: true,
        createdAt: true,
        roleSlot: { select: { name: true } },
        idea: { select: { id: true, title: true, weekendDate: true } },
      },
    }),
    db.joinRequest.count({ where }),
  ]);
  const items = rows.map((row) => ({ id: row.id, createdAt: row.createdAt, roleName: row.roleSlot.name, idea: row.idea }));
  return capped(items, total);
}

/** Everything /dashboard shows for `viewerId` (the session user). */
export async function getDashboard(viewerId: string, deps: Pick<Deps, "now">): Promise<Dashboard> {
  const now = deps.now();
  const [pendingRequests, ideas, teams, ownRequests] = await Promise.all([
    loadPendingRequests(viewerId),
    loadIdeas(viewerId, now),
    loadTeams(viewerId, deps),
    loadOwnRequests(viewerId),
  ]);
  return { pendingRequests, ideas, teams, ownRequests };
}
