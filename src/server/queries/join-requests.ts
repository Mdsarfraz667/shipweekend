import "server-only";
import { JOIN_LIMITS } from "@/config/join";
import type { GateStatus, JoinRequestStatus } from "@/generated/prisma/client";
import { isWeekendOver } from "@/lib/dates";
import { MISSED_MESSAGES } from "@/lib/missed-weekend";
import { db } from "@/server/db";

/** Read-only data for the join UI on /ideas/[id]. Permission rules live in the service. */

export type JoinRole = { id: string; name: string; filled: boolean };

export type JoinSectionData = {
  ideaId: string;
  ownerId: string;
  memberUserIds: string[];
  roles: JoinRole[];
  /** Why nobody can request right now, or null when requests are open. */
  closedReason: string | null;
};

/** Idea + team state needed to decide what the join section shows. Null when the idea does not exist. */
export async function getJoinSectionData(ideaId: string, now: Date): Promise<JoinSectionData | null> {
  const idea = await db.idea.findUnique({
    where: { id: ideaId },
    select: {
      id: true,
      ownerId: true,
      status: true,
      weekendDate: true,
      roleSlots: { orderBy: { position: "asc" }, select: { id: true, name: true, member: { select: { id: true } } } },
      team: { select: { status: true, memberCount: true, members: { select: { userId: true } } } },
    },
  });
  if (!idea) return null;

  const roles = idea.roleSlots.map((slot) => ({ id: slot.id, name: slot.name, filled: slot.member !== null }));
  const memberCount = Math.max(idea.team?.memberCount ?? 0, idea.team?.members.length ?? 0);
  return {
    ideaId: idea.id,
    ownerId: idea.ownerId,
    memberUserIds: idea.team?.members.map((m) => m.userId) ?? [],
    roles,
    closedReason: closedReason({
      ideaOpen: idea.status === "OPEN",
      teamForming: idea.team?.status === "FORMING",
      weekendOver: isWeekendOver(idea.weekendDate, now),
      teamFull: memberCount >= JOIN_LIMITS.maxTeamSize,
      hasOpenRole: roles.some((role) => !role.filled),
    }),
  };
}

function closedReason(state: {
  ideaOpen: boolean;
  teamForming: boolean;
  weekendOver: boolean;
  teamFull: boolean;
  hasOpenRole: boolean;
}): string | null {
  if (!state.ideaOpen) return "This idea is closed.";
  if (!state.teamForming) return "This team has already started.";
  if (state.weekendOver) return MISSED_MESSAGES.request;
  if (state.teamFull || !state.hasOpenRole) return "This team is full.";
  return null;
}

export type OwnerJoinRequest = {
  id: string;
  status: JoinRequestStatus;
  message: string | null;
  createdAt: Date;
  decidedAt: Date | null;
  role: { id: string; name: string };
  requester: { id: string; name: string | null; username: string | null; image: string | null };
};

export type OwnerJoinRequests = { pending: OwnerJoinRequest[]; decided: OwnerJoinRequest[] };

/**
 * All requests for an idea, split into pending (oldest first) and decided (newest first).
 * Returns null unless `viewerId` owns the idea, so requester details never leak to others.
 */
export async function getJoinRequestsForOwner(ideaId: string, viewerId: string): Promise<OwnerJoinRequests | null> {
  const idea = await db.idea.findUnique({ where: { id: ideaId }, select: { ownerId: true } });
  if (!idea || idea.ownerId !== viewerId) return null;

  const rows = await db.joinRequest.findMany({
    where: { ideaId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      status: true,
      message: true,
      createdAt: true,
      decidedAt: true,
      roleSlot: { select: { id: true, name: true } },
      user: { select: { id: true, name: true, username: true, image: true } },
    },
  });
  const views: OwnerJoinRequest[] = rows.map((row) => ({
    id: row.id,
    status: row.status,
    message: row.message,
    createdAt: row.createdAt,
    decidedAt: row.decidedAt,
    role: row.roleSlot,
    requester: row.user,
  }));
  return {
    pending: views.filter((r) => r.status === "PENDING"),
    decided: views
      .filter((r) => r.status !== "PENDING")
      .sort((a, b) => (b.decidedAt?.getTime() ?? 0) - (a.decidedAt?.getTime() ?? 0)),
  };
}

export type OwnJoinRequest = {
  id: string;
  status: JoinRequestStatus;
  message: string | null;
  createdAt: Date;
  decidedAt: Date | null;
  roleName: string;
};

/** The current user's own request for an idea, if any. */
export async function getOwnJoinRequest(ideaId: string, userId: string): Promise<OwnJoinRequest | null> {
  const row = await db.joinRequest.findUnique({
    where: { ideaId_userId: { ideaId, userId } },
    select: { id: true, status: true, message: true, createdAt: true, decidedAt: true, roleSlot: { select: { name: true } } },
  });
  if (!row) return null;
  return {
    id: row.id,
    status: row.status,
    message: row.message,
    createdAt: row.createdAt,
    decidedAt: row.decidedAt,
    roleName: row.roleSlot.name,
  };
}

/** The viewer's stored gate status (no GitHub call): decides whether to show the form or a profile link. */
export async function getViewerGateStatus(userId: string): Promise<GateStatus | null> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { gateStatus: true } });
  return user?.gateStatus ?? null;
}
