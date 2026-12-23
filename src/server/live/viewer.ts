import "server-only";
import { getToken } from "next-auth/jwt";
import { trustedProxyHops } from "@/config/env";
import { LIVE_OPEN_STREAM_CAPS } from "@/config/live";
import { clientIp } from "@/lib/client-ip";

export type LiveViewerSlot = { kind: "user" | "address"; key: string; max: number };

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
 * Whose streams and requests are counted together, and how many open streams are allowed.
 * Signed out, that is the client address (clientIp, D-030).
 */
export async function liveViewerSlot(request: Request): Promise<LiveViewerSlot> {
  const userId = await sessionUserId(request);
  if (userId) return { kind: "user", key: `user:${userId}`, max: LIVE_OPEN_STREAM_CAPS.perUser };
  const address = clientIp(request.headers, trustedProxyHops());
  return { kind: "address", key: `address:${address}`, max: LIVE_OPEN_STREAM_CAPS.perAddress };
}
