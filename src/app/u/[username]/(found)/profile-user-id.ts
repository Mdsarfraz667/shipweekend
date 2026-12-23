import "server-only";
import { cache } from "react";
import { db } from "@/server/db";

/**
 * Internal id of the user with exactly this (canonical) username, for server
 * components that load per-user data (shipped projects, reliability).
 *
 * Kept out of getPublicProfile on purpose: that DTO is what the page may show
 * and must never carry the id. This value is only passed to server components,
 * never to a client component, so it does not reach the HTML or RSC payload.
 */
export const getProfileUserId = cache(async (username: string): Promise<string | null> => {
  const row = await db.user.findUnique({ where: { username }, select: { id: true } });
  return row?.id ?? null;
});
