/**
 * Seed notifications (F-13), derived from the same team specs as the join requests, teams
 * and demos, so every notification matches an event the seed also creates. Pure: no
 * database access. Events from the last day are unread; older ones were read an hour later.
 */
import type { NotificationType } from "@/generated/prisma/enums";
import type { SeedTeam } from "./data";

const HOUR_MS = 60 * 60 * 1000;
const UNREAD_WINDOW_MS = 24 * HOUR_MS;

export type SeedNotification = {
  userId: string;
  type: NotificationType;
  actorId: string;
  ideaId: string;
  teamId: string | null;
  createdAt: Date;
  readAt: Date | null;
};

export type SeedTeamIds = {
  ideaId: string;
  teamId: string;
  joinedAt: Date;
  /** When the seed's pending requests were sent. */
  pendingAt: Date;
  userId: (key: string) => string;
};

export function seedNotificationRows(spec: SeedTeam, ids: SeedTeamIds, now: Date): SeedNotification[] {
  const { ideaId, teamId, joinedAt, pendingAt, userId } = ids;
  const owner = userId(spec.ownerKey);
  const memberKeys = spec.roles.flatMap((role) => (role.memberKey ? [role.memberKey] : []));
  const row = (
    recipientKey: string,
    type: NotificationType,
    actorId: string,
    createdAt: Date,
    withTeam: boolean,
  ): SeedNotification => ({
    userId: userId(recipientKey),
    type,
    actorId,
    ideaId,
    teamId: withTeam ? teamId : null,
    createdAt,
    readAt: now.getTime() - createdAt.getTime() < UNREAD_WINDOW_MS ? null : new Date(createdAt.getTime() + HOUR_MS),
  });

  const received = (spec.pending ?? []).map((p) =>
    row(spec.ownerKey, "JOIN_REQUEST_RECEIVED", userId(p.userKey), pendingAt, false),
  );
  const accepted = memberKeys.map((key) => row(key, "JOIN_REQUEST_ACCEPTED", owner, joinedAt, true));
  const startedAt = spec.startedAt;
  const started = startedAt ? memberKeys.map((key) => row(key, "TEAM_STARTED", owner, startedAt, true)) : [];
  const submitter = spec.demo?.submittedByKey;
  const demoRows = submitter
    ? [spec.ownerKey, ...memberKeys]
        .filter((key) => key !== submitter)
        .map((key) => row(key, "DEMO_SUBMITTED", userId(submitter), spec.shippedAt ?? now, true))
    : [];
  return [...received, ...accepted, ...started, ...demoRows];
}
