import "server-only";
import { getToken } from "next-auth/jwt";
import { LIVE_OPEN_STREAM_CAPS } from "@/config/live";

export type LiveViewerSlot = { key: string; max: number };

const SESSION_COOKIE = "authjs.session-token";
const SECURE_SESSION_COOKIE = `__Secure-${SESSION_COOKIE}`;

/**
 * The user id in the request's own Auth.js session cookie, or null. The cookie is encrypted
 * with AUTH_SECRET, so it cannot be made up. Read from the request and not through `auth()`,
 * which needs a Next.js request scope; there is no database read, because the id only picks
 * a counter and gives no access.
 */
async function sessionUserId(request: Request): Promise<string | null> {
  const secret = process.env.AUTH_SECRET;
  if (!secret) return null;
  const secure = (request.headers.get("cookie") ?? "").includes(SECURE_SESSION_COOKIE);
  const token = await getToken({
    req: request,
    secret,
    secureCookie: secure,
    cookieName: secure ? SECURE_SESSION_COOKIE : SESSION_COOKIE,
  });
  return token?.sub ?? null;
}

/**
 * The last address in X-Forwarded-For is the one the nearest proxy saw; earlier ones are
 * whatever the client wrote. Without a proxy Next.js fills the header from the socket, but
 * keeps a value the client sent (D-029, known limits).
 */
function clientAddress(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "unknown";
}

/** Whose open streams are counted together, and how many of them are allowed. */
export async function liveViewerSlot(request: Request): Promise<LiveViewerSlot> {
  const userId = await sessionUserId(request);
  if (userId) return { key: `user:${userId}`, max: LIVE_OPEN_STREAM_CAPS.perUser };
  return { key: `address:${clientAddress(request)}`, max: LIVE_OPEN_STREAM_CAPS.perAddress };
}
