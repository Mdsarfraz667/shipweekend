import "server-only";
import { bestFit, matchRole, type DeveloperMatchInput, type MatchResult } from "@/lib/matching";
import { db } from "@/server/db";

/**
 * Read-only data for explainable matching (docs/FEATURES.md F-12). Loads only public
 * profile fields (skills, experience level, time zone) and hands them to the pure
 * matcher in src/lib/matching.ts. Results carry sentences and labels, never ids of
 * other users, emails or gate numbers. Matching never changes who may request or accept.
 */

/** What the viewer sees about their own fit. Nothing is computed for signed-out visitors. */
export type ViewerFitStatus = "signed-out" | "incomplete" | "ready";

export type BrowseFits =
  | { status: "signed-out" }
  | { status: "incomplete" }
  /** Best open role per idea id; null for the viewer's own idea or a team they are on. */
  | { status: "ready"; byIdea: Record<string, MatchResult | null> };

export type IdeaFits =
  | { status: "signed-out" }
  /** Own idea, already on the team, or the idea does not take requests: nothing to show. */
  | { status: "not-applicable" }
  | { status: "incomplete" }
  /** One fit per open role, in slot order. */
  | { status: "ready"; roles: MatchResult[] };

/** Requester fit by join-request id, pending requests only. */
export type RequesterFits = Record<string, MatchResult>;

const MATCH_PROFILE_SELECT = { skills: true, experienceLevel: true, timezone: true } as const;

/** The viewer's matching inputs, or null when their profile is not completed. */
async function loadCompletedProfile(viewerId: string): Promise<DeveloperMatchInput | null> {
  const row = await db.user.findUnique({
    where: { id: viewerId },
    select: { ...MATCH_PROFILE_SELECT, profileCompletedAt: true },
  });
  if (!row?.profileCompletedAt) return null;
  return { skills: row.skills, experienceLevel: row.experienceLevel, timezone: row.timezone };
}

type BrowseIdea = { id: string; stack: string[]; weekendDate: Date; openRoles: string[] };

/**
 * The viewer's best-fitting open role for each idea on a browse page (ties: first open
 * role in slot order). Order and pagination of the list are not touched.
 */
export async function getBrowseFits(viewerId: string | null, ideas: readonly BrowseIdea[]): Promise<BrowseFits> {
  if (!viewerId) return { status: "signed-out" };
  const developer = await loadCompletedProfile(viewerId);
  if (!developer) return { status: "incomplete" };
  if (ideas.length === 0) return { status: "ready", byIdea: {} };

  const rows = await db.idea.findMany({
    where: { id: { in: ideas.map((idea) => idea.id) } },
    select: {
      id: true,
      ownerId: true,
      owner: { select: { experienceLevel: true, timezone: true } },
      team: { select: { members: { where: { userId: viewerId }, select: { id: true } } } },
    },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));

  const byIdea = Object.fromEntries(
    ideas.map((idea) => {
      const row = byId.get(idea.id);
      const excluded = !row || row.ownerId === viewerId || (row.team?.members.length ?? 0) > 0;
      if (excluded) return [idea.id, null];
      const fits = idea.openRoles.map((role) => matchRole({ developer, owner: row.owner, idea, role }));
      return [idea.id, bestFit(fits)];
    }),
  );
  return { status: "ready", byIdea };
}

/** One fit per open role of an idea that takes requests, for a viewer who is neither owner nor member. */
export async function getIdeaFits(ideaId: string, viewerId: string | null): Promise<IdeaFits> {
  if (!viewerId) return { status: "signed-out" };

  const idea = await db.idea.findUnique({
    where: { id: ideaId },
    select: {
      ownerId: true,
      status: true,
      stack: true,
      weekendDate: true,
      owner: { select: { experienceLevel: true, timezone: true } },
      team: { select: { status: true, members: { where: { userId: viewerId }, select: { id: true } } } },
      roleSlots: { where: { member: { is: null } }, orderBy: { position: "asc" }, select: { name: true } },
    },
  });
  const takesRequests = idea?.status === "OPEN" && idea.team?.status === "FORMING" && idea.roleSlots.length > 0;
  const involved = idea?.ownerId === viewerId || (idea?.team?.members.length ?? 0) > 0;
  if (!idea || !takesRequests || involved) return { status: "not-applicable" };

  const developer = await loadCompletedProfile(viewerId);
  if (!developer) return { status: "incomplete" };

  const roles = idea.roleSlots.map((slot) => matchRole({ developer, owner: idea.owner, idea, role: slot.name }));
  return { status: "ready", roles };
}

/**
 * Why each pending requester fits the role they asked for, worded for the owner.
 * Null unless `viewerId` owns the idea.
 */
export async function getRequesterFits(ideaId: string, viewerId: string): Promise<RequesterFits | null> {
  const idea = await db.idea.findUnique({
    where: { id: ideaId },
    select: {
      ownerId: true,
      stack: true,
      weekendDate: true,
      owner: { select: { experienceLevel: true, timezone: true } },
      joinRequests: {
        where: { status: "PENDING" },
        select: { id: true, roleSlot: { select: { name: true } }, user: { select: MATCH_PROFILE_SELECT } },
      },
    },
  });
  if (!idea || idea.ownerId !== viewerId) return null;

  return Object.fromEntries(
    idea.joinRequests.map((request) => [
      request.id,
      matchRole({ developer: request.user, owner: idea.owner, idea, role: request.roleSlot.name, perspective: "owner" }),
    ]),
  );
}

/**
 * Batched getRequesterFits for the dashboard (F-14): the same owner-worded fit for many
 * pending requests across the viewer's ideas, in one query. Requests that are not
 * pending or whose idea `viewerId` does not own are skipped, so the result never
 * describes someone else's requester.
 */
export async function getPendingRequesterFits(viewerId: string, requestIds: readonly string[]): Promise<RequesterFits> {
  if (requestIds.length === 0) return {};
  const requests = await db.joinRequest.findMany({
    where: { id: { in: [...requestIds] }, status: "PENDING", idea: { ownerId: viewerId } },
    select: {
      id: true,
      roleSlot: { select: { name: true } },
      user: { select: MATCH_PROFILE_SELECT },
      idea: { select: { stack: true, weekendDate: true, owner: { select: { experienceLevel: true, timezone: true } } } },
    },
  });

  return Object.fromEntries(
    requests.map((request) => [
      request.id,
      matchRole({
        developer: request.user,
        owner: request.idea.owner,
        idea: request.idea,
        role: request.roleSlot.name,
        perspective: "owner",
      }),
    ]),
  );
}
