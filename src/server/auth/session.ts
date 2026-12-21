import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { db } from "@/server/db";
import { safeCallbackUrl } from "@/lib/safe-redirect";
import type { SessionUser } from "@/server/auth/test-login";

export type CurrentUser = SessionUser;

/** Request header set by src/proxy.ts with the current path + query. */
export const PATHNAME_HEADER = "x-shipweekend-path";

/**
 * The signed-in user, read from the Auth.js session and confirmed against the
 * database (a JWT for a deleted user counts as signed out). Memoised per request.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const session = await auth();
  const id = session?.user?.id;
  if (!id) return null;
  return db.user.findUnique({
    where: { id },
    select: { id: true, username: true, name: true, image: true },
  });
});

/**
 * The signed-in user, or a redirect to /signin?callbackUrl=<path>.
 * `returnTo` defaults to the current request path (set by the proxy).
 * Server actions and pages must use this; never trust a user id from the client.
 */
export async function requireUser(returnTo?: string): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (user) return user;
  const path = safeCallbackUrl(returnTo ?? (await headers()).get(PATHNAME_HEADER), "/");
  redirect(`/signin?callbackUrl=${encodeURIComponent(path)}`);
}
