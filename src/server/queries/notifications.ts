import "server-only";
import { z } from "zod";
import type { NotificationType, Prisma } from "@/generated/prisma/client";
import { formatWeekendDate } from "@/lib/format-date";
import { NOTIFICATIONS_MAX_PAGE, NOTIFICATIONS_PAGE_SIZE } from "@/config/notifications";
import { db } from "@/server/db";

/*
 * Reading notifications (docs/FEATURES.md F-13). Always for one user id, which callers
 * take from the session. The sentence is built here, at read time, from the type and the
 * linked rows' public fields, so it never goes stale and no user text is copied.
 */

export type NotificationItem = {
  id: string;
  type: NotificationType;
  text: string;
  /** /ideas/<id> or /teams/<id>; null only if the linked rows are gone. */
  href: string | null;
  createdAt: Date;
  unread: boolean;
};

export type NotificationPage = {
  items: NotificationItem[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  unread: number;
};

/** Unread notifications of `userId` (served by the (userId, readAt, createdAt) index). */
export async function getUnreadCount(userId: string): Promise<number> {
  return db.notification.count({ where: { userId, readAt: null } });
}

/** `?page=` → 1..NOTIFICATIONS_MAX_PAGE. Anything that is not a positive whole number becomes 1. */
const pageParamSchema = z
  .string()
  .regex(/^\d{1,9}$/)
  .transform((value) => Math.min(Math.max(1, Number(value)), NOTIFICATIONS_MAX_PAGE))
  .catch(1);

export function parseNotificationsPage(value: string | string[] | undefined): number {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw === undefined ? 1 : pageParamSchema.parse(raw);
}

const notificationSelect = {
  id: true,
  type: true,
  createdAt: true,
  readAt: true,
  ideaId: true,
  teamId: true,
  actor: { select: { name: true, username: true } },
  idea: { select: { title: true, weekendDate: true } },
  team: { select: { idea: { select: { id: true, title: true } } } },
} satisfies Prisma.NotificationSelect;

type NotificationRow = Prisma.NotificationGetPayload<{ select: typeof notificationSelect }>;

const UNKNOWN_ACTOR = "Someone";

function actorName(actor: NotificationRow["actor"]): string {
  return actor?.name?.trim() || actor?.username || UNKNOWN_ACTOR;
}

/** “Title” in quotes, or a neutral phrase when the idea is gone. */
function ideaPhrase(row: NotificationRow, fallback: string): string {
  const title = row.idea?.title ?? row.team?.idea.title;
  return title ? `“${title}”` : fallback;
}

/** The sentence for one notification. Pure; exported for unit tests. */
export function notificationText(row: NotificationRow): string {
  const actor = actorName(row.actor);
  switch (row.type) {
    case "JOIN_REQUEST_RECEIVED":
      return `${actor} asked to join ${ideaPhrase(row, "your idea")}.`;
    case "JOIN_REQUEST_ACCEPTED":
      return `${actor} accepted your request to join ${ideaPhrase(row, "their team")}. You are on the team.`;
    case "JOIN_REQUEST_DECLINED":
      return `Your request to join ${ideaPhrase(row, "an idea")} was declined.`;
    case "TEAM_STARTED":
      return `${actor} started the team for ${ideaPhrase(row, "your idea")}. The weekend build is on.`;
    case "DEMO_SUBMITTED":
      return `${actor} submitted the demo for ${ideaPhrase(row, "your team")}.`;
    case "IDEA_RESCHEDULED":
      return `${actor} moved ${ideaPhrase(row, "an idea")} to ${row.idea ? formatWeekendDate(row.idea.weekendDate) : "a later weekend"}.`;
  }
}

const TEAM_TYPES: ReadonlySet<NotificationType> = new Set(["JOIN_REQUEST_ACCEPTED", "TEAM_STARTED", "DEMO_SUBMITTED"]);

/** Team events (and "accepted": you are now on the team) open the team page; requests open the idea. */
export function notificationHref(row: Pick<NotificationRow, "type" | "ideaId" | "teamId">): string | null {
  if (TEAM_TYPES.has(row.type) && row.teamId) return `/teams/${encodeURIComponent(row.teamId)}`;
  if (row.ideaId) return `/ideas/${encodeURIComponent(row.ideaId)}`;
  if (row.teamId) return `/teams/${encodeURIComponent(row.teamId)}`;
  return null;
}

function toItem(row: NotificationRow): NotificationItem {
  return {
    id: row.id,
    type: row.type,
    text: notificationText(row),
    href: notificationHref(row),
    createdAt: row.createdAt,
    unread: row.readAt === null,
  };
}

/**
 * One page of `userId`'s notifications, newest first. A page past the end is clamped to
 * the last page (page 1 when there are none).
 */
export async function getNotificationsPage(userId: string, requestedPage: number): Promise<NotificationPage> {
  const pageSize = NOTIFICATIONS_PAGE_SIZE;
  const [total, unread] = await Promise.all([
    db.notification.count({ where: { userId } }),
    getUnreadCount(userId),
  ]);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, Math.trunc(requestedPage) || 1), totalPages);
  const rows =
    total === 0
      ? []
      : await db.notification.findMany({
          where: { userId },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          select: notificationSelect,
        });
  return { items: rows.map(toItem), page, pageSize, total, totalPages, unread };
}
