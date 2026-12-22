/**
 * F-13: reading and marking notifications. Everything is scoped to the caller's user id;
 * another user's row is NOT_FOUND and never changes.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { NOTIFICATIONS_MAX_PAGE, NOTIFICATIONS_PAGE_SIZE } from "@/config/notifications";
import type { NotificationType } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { getNotificationsPage, getUnreadCount, parseNotificationsPage } from "@/server/queries/notifications";
import { markAllNotificationsRead, markNotificationRead } from "@/server/services/notifications";
import { resetDb } from "../setup/reset-db";
import { TEST_NOW, createIdeaWithTeam, createUser, testDeps } from "../factories";

beforeEach(resetDb);

const deps = testDeps();
const MINUTE_MS = 60_000;

async function addNotification(options: {
  userId: string;
  type?: NotificationType;
  actorId?: string | null;
  ideaId?: string | null;
  teamId?: string | null;
  minutesAgo?: number;
  read?: boolean;
}) {
  const createdAt = new Date(TEST_NOW.getTime() - (options.minutesAgo ?? 0) * MINUTE_MS);
  return db.notification.create({
    data: {
      userId: options.userId,
      type: options.type ?? "JOIN_REQUEST_RECEIVED",
      actorId: options.actorId ?? null,
      ideaId: options.ideaId ?? null,
      teamId: options.teamId ?? null,
      createdAt,
      readAt: options.read ? createdAt : null,
    },
  });
}

describe("markNotificationRead", () => {
  it("marks only the caller's row", async () => {
    const me = await createUser();
    const mine = await addNotification({ userId: me.id });
    const alsoMine = await addNotification({ userId: me.id });

    const result = await markNotificationRead(me.id, { id: mine.id }, deps);

    expect(result).toEqual({ ok: true, data: { id: mine.id } });
    expect((await db.notification.findUniqueOrThrow({ where: { id: mine.id } })).readAt).toEqual(TEST_NOW);
    expect((await db.notification.findUniqueOrThrow({ where: { id: alsoMine.id } })).readAt).toBeNull();
  });

  it("returns NOT_FOUND for another user's notification and changes nothing", async () => {
    const me = await createUser();
    const other = await createUser();
    const theirs = await addNotification({ userId: other.id });

    const result = await markNotificationRead(me.id, { id: theirs.id }, deps);

    expect(result).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    expect((await db.notification.findUniqueOrThrow({ where: { id: theirs.id } })).readAt).toBeNull();
  });

  it("gives the same NOT_FOUND for an id that does not exist", async () => {
    const me = await createUser();
    const result = await markNotificationRead(me.id, { id: "no-such-notification" }, deps);
    expect(result).toMatchObject({ ok: false, error: { code: "NOT_FOUND", message: "That notification does not exist." } });
  });

  it("is a no-op on a row that is already read (keeps the first readAt)", async () => {
    const me = await createUser();
    const read = await addNotification({ userId: me.id, read: true, minutesAgo: 30 });

    const result = await markNotificationRead(me.id, { id: read.id }, testDeps({ now: new Date(TEST_NOW.getTime() + MINUTE_MS) }));

    expect(result.ok).toBe(true);
    expect((await db.notification.findUniqueOrThrow({ where: { id: read.id } })).readAt).toEqual(read.readAt);
  });

  it.each([[{}], [{ id: "" }], [{ id: "x".repeat(65) }], [null], [{ id: 42 }]])("rejects invalid input %j", async (input) => {
    const me = await createUser();
    await addNotification({ userId: me.id });

    const result = await markNotificationRead(me.id, input, deps);

    expect(result).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(await getUnreadCount(me.id)).toBe(1);
  });
});

describe("markAllNotificationsRead", () => {
  it("marks every unread row of the caller and nobody else's", async () => {
    const me = await createUser();
    const other = await createUser();
    await addNotification({ userId: me.id });
    await addNotification({ userId: me.id });
    await addNotification({ userId: me.id, read: true });
    await addNotification({ userId: other.id });

    const result = await markAllNotificationsRead(me.id, {}, deps);

    expect(result).toEqual({ ok: true, data: { count: 2 } });
    expect(await getUnreadCount(me.id)).toBe(0);
    expect(await getUnreadCount(other.id)).toBe(1);
  });
});

describe("getUnreadCount", () => {
  it("counts only the user's unread rows", async () => {
    const me = await createUser();
    const other = await createUser();
    await addNotification({ userId: me.id });
    await addNotification({ userId: me.id });
    await addNotification({ userId: me.id });
    await addNotification({ userId: me.id, read: true });
    await addNotification({ userId: other.id });

    expect(await getUnreadCount(me.id)).toBe(3);
    expect(await getUnreadCount(other.id)).toBe(1);
  });
});

describe("getNotificationsPage", () => {
  it("lists the user's rows newest first with text, link and unread flag", async () => {
    const owner = await createUser({ name: "Ada Owner" });
    const requester = await createUser({ name: "Grace Requester" });
    const { idea, team } = await createIdeaWithTeam({ ownerId: owner.id, title: "Snack tracker" });
    await addNotification({ userId: requester.id, type: "JOIN_REQUEST_ACCEPTED", actorId: owner.id, ideaId: idea.id, teamId: team.id, minutesAgo: 10, read: true });
    await addNotification({ userId: requester.id, type: "TEAM_STARTED", actorId: owner.id, ideaId: idea.id, teamId: team.id, minutesAgo: 1 });
    await addNotification({ userId: owner.id, type: "JOIN_REQUEST_RECEIVED", actorId: requester.id, ideaId: idea.id });

    const page = await getNotificationsPage(requester.id, 1);

    expect(page).toMatchObject({ page: 1, total: 2, totalPages: 1, unread: 1 });
    expect(page.items.map((i) => ({ text: i.text, href: i.href, unread: i.unread }))).toEqual([
      { text: "Ada Owner started the team for “Snack tracker”. The weekend build is on.", href: `/teams/${team.id}`, unread: true },
      { text: "Ada Owner accepted your request to join “Snack tracker”. You are on the team.", href: `/teams/${team.id}`, unread: false },
    ]);
    const ownerPage = await getNotificationsPage(owner.id, 1);
    expect(ownerPage.items.map((i) => [i.text, i.href])).toEqual([
      ["Grace Requester asked to join “Snack tracker”.", `/ideas/${idea.id}`],
    ]);
  });

  it("builds every sentence from public fields only and links declines and demos", async () => {
    const owner = await createUser({ name: "Ada Owner", email: "ada@example.com" });
    const me = await createUser();
    const { idea, team } = await createIdeaWithTeam({ ownerId: owner.id, title: "Snack tracker" });
    await addNotification({ userId: me.id, type: "JOIN_REQUEST_DECLINED", actorId: owner.id, ideaId: idea.id, minutesAgo: 2 });
    await addNotification({ userId: me.id, type: "DEMO_SUBMITTED", actorId: owner.id, ideaId: idea.id, teamId: team.id });

    const page = await getNotificationsPage(me.id, 1);

    expect(page.items.map((i) => [i.text, i.href])).toEqual([
      ["Ada Owner submitted the demo for “Snack tracker”.", `/teams/${team.id}`],
      ["Your request to join “Snack tracker” was declined.", `/ideas/${idea.id}`],
    ]);
    expect(JSON.stringify(page)).not.toContain("ada@example.com");
  });

  it("still reads well when the actor's account was deleted", async () => {
    const owner = await createUser();
    const gone = await createUser({ name: "Leaving Soon" });
    const { idea } = await createIdeaWithTeam({ ownerId: owner.id, title: "Snack tracker" });
    await addNotification({ userId: owner.id, type: "JOIN_REQUEST_RECEIVED", actorId: gone.id, ideaId: idea.id });

    await db.user.delete({ where: { id: gone.id } });
    const page = await getNotificationsPage(owner.id, 1);

    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ text: "Someone asked to join “Snack tracker”.", href: `/ideas/${idea.id}` });
  });

  it("still reads well without a linked idea, and deleting the idea removes its notifications", async () => {
    const owner = await createUser();
    const me = await createUser();
    const { idea } = await createIdeaWithTeam({ ownerId: owner.id });
    await addNotification({ userId: me.id, type: "JOIN_REQUEST_DECLINED", actorId: owner.id });
    await addNotification({ userId: me.id, type: "JOIN_REQUEST_DECLINED", actorId: owner.id, ideaId: idea.id });

    await db.teamMember.deleteMany({ where: { team: { ideaId: idea.id } } });
    await db.idea.delete({ where: { id: idea.id } });
    const page = await getNotificationsPage(me.id, 1);

    expect(page.items.map((i) => [i.text, i.href])).toEqual([["Your request to join an idea was declined.", null]]);
  });

  it("paginates newest first and clamps a page past the end to the last page", async () => {
    const me = await createUser();
    const total = NOTIFICATIONS_PAGE_SIZE + 3;
    await db.notification.createMany({
      data: Array.from({ length: total }, (_, i) => ({
        userId: me.id,
        type: "JOIN_REQUEST_DECLINED" as const,
        createdAt: new Date(TEST_NOW.getTime() - i * MINUTE_MS),
      })),
    });

    const first = await getNotificationsPage(me.id, 1);
    const second = await getNotificationsPage(me.id, 2);
    const beyond = await getNotificationsPage(me.id, 99);

    expect(first).toMatchObject({ page: 1, totalPages: 2, total, unread: total });
    expect(first.items).toHaveLength(NOTIFICATIONS_PAGE_SIZE);
    expect(first.items[0].createdAt).toEqual(TEST_NOW);
    expect(second.items).toHaveLength(3);
    expect(second.items[0].createdAt.getTime()).toBeLessThan(first.items.at(-1)!.createdAt.getTime());
    expect(beyond.page).toBe(2);
    expect(beyond.items.map((i) => i.id)).toEqual(second.items.map((i) => i.id));
  });

  it("returns an empty first page for a user with no notifications", async () => {
    const me = await createUser();
    expect(await getNotificationsPage(me.id, 5)).toEqual({
      items: [],
      page: 1,
      pageSize: NOTIFICATIONS_PAGE_SIZE,
      total: 0,
      totalPages: 1,
      unread: 0,
    });
  });
});

describe("parseNotificationsPage", () => {
  it.each([
    [undefined, 1],
    ["1", 1],
    ["3", 3],
    ["0", 1],
    ["-2", 1],
    ["abc", 1],
    ["2.5", 1],
    [["4", "5"], 4],
    ["999999999", NOTIFICATIONS_MAX_PAGE],
    ["1".repeat(30), 1],
  ])("%j → %i", (raw, expected) => {
    expect(parseNotificationsPage(raw as string | string[] | undefined)).toBe(expected);
  });
});
