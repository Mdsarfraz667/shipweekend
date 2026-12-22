import "server-only";
import { isWeekendOver, weekendEnd } from "@/lib/dates";
import { computeReliability, type ReliabilityResult } from "@/lib/reliability";
import { db } from "@/server/db";
import { getDeps, type Deps } from "@/server/deps";
import { confirmingClosedReason, type ConfirmingClosedReason } from "@/server/services/participation";

export type ConfirmationTeammate = {
  userId: string;
  displayName: string;
  username: string | null;
  /** The viewer's recorded answer for this teammate, or null if not answered yet. */
  answer: boolean | null;
};

export type ConfirmationState = {
  teamId: string;
  isMember: boolean;
  /** True when the viewer is a member and the confirmation window is open. */
  open: boolean;
  /** Why confirming is closed; null when open. */
  closedReason: ConfirmingClosedReason | "NOT_MEMBER" | null;
  /** Monday 00:00 UTC after the team's weekend. */
  opensAt: Date;
  /** True once `opensAt` has passed. */
  weekendOver: boolean;
  /** Other members of the team (empty for non-members). */
  teammates: ConfirmationTeammate[];
};

/**
 * What the confirmation section shows for `viewerId` (null = signed out).
 * Returns null when the team does not exist.
 */
export async function getConfirmationState(
  teamId: string,
  viewerId: string | null,
  deps: Deps = getDeps(),
): Promise<ConfirmationState | null> {
  const team = await db.team.findUnique({
    where: { id: teamId },
    select: {
      id: true,
      status: true,
      idea: { select: { weekendDate: true } },
      members: {
        orderBy: [{ isOwner: "desc" }, { joinedAt: "asc" }],
        select: { user: { select: { id: true, name: true, username: true } } },
      },
    },
  });
  if (!team) return null;

  const opensAt = weekendEnd(team.idea.weekendDate);
  const weekendOver = isWeekendOver(team.idea.weekendDate, deps.now());
  const isMember = viewerId !== null && team.members.some((m) => m.user.id === viewerId);
  if (!isMember) {
    return { teamId: team.id, isMember: false, open: false, closedReason: "NOT_MEMBER", opensAt, weekendOver, teammates: [] };
  }

  const answers = await db.participationConfirmation.findMany({
    where: { teamId: team.id, confirmerId: viewerId },
    select: { subjectId: true, tookPart: true },
  });
  const answerBySubject = new Map(answers.map((a) => [a.subjectId, a.tookPart]));

  const teammates = team.members
    .filter((m) => m.user.id !== viewerId)
    .map(({ user }) => ({
      userId: user.id,
      displayName: user.name ?? user.username ?? "Teammate",
      username: user.username,
      answer: answerBySubject.get(user.id) ?? null,
    }));

  const closedReason = confirmingClosedReason(
    { status: team.status, weekendDate: team.idea.weekendDate },
    deps.now(),
  );
  return { teamId: team.id, isMember: true, open: closedReason === null, closedReason, opensAt, weekendOver, teammates };
}

/** Loads every confirmation about `userId` and scores it (src/lib/reliability.ts). */
export async function getReliabilityForUser(userId: string, deps: Deps = getDeps()): Promise<ReliabilityResult> {
  const rows = await db.participationConfirmation.findMany({
    where: { subjectId: userId },
    select: {
      teamId: true,
      confirmerId: true,
      tookPart: true,
      team: { select: { status: true, idea: { select: { weekendDate: true } } } },
    },
  });

  const teams = [...new Map(rows.map((r) => [r.teamId, r])).values()].map((r) => ({
    teamId: r.teamId,
    status: r.team.status,
    weekendDate: r.team.idea.weekendDate,
  }));
  const votes = rows.map((r) => ({ teamId: r.teamId, confirmerId: r.confirmerId, tookPart: r.tookPart }));

  return computeReliability({ votes, teams, now: deps.now() });
}
