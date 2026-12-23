import "server-only";
import { isIPv6 } from "node:net";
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

const IPV4_MAPPED_PREFIX = /^::ffff:(?=[\d.]+$)/i;
const IPV6_GROUPS = 8;
const IPV6_NETWORK_GROUPS = 4;

/**
 * The part of an address that counts as one client. IPv6 clients usually own a whole /64
 * network and can pick a new address in it at will, so only the network part counts.
 */
function addressKey(raw: string): string {
  const address = raw.replace(IPV4_MAPPED_PREFIX, "");
  if (!isIPv6(address)) return address;
  const [head, tail = ""] = address.split("::");
  const [left, right] = [head, tail].map((part) => part.split(":").filter(Boolean));
  const zeros = Array<string>(Math.max(0, IPV6_GROUPS - left.length - right.length)).fill("0");
  const network = [...left, ...zeros, ...right].slice(0, IPV6_NETWORK_GROUPS);
  return `${network.map((group) => parseInt(group, 16).toString(16)).join(":")}::/64`;
}

/** Whose open streams are counted together, and how many of them are allowed. */
export async function liveViewerSlot(request: Request): Promise<LiveViewerSlot> {
  const userId = await sessionUserId(request);
  if (userId) return { key: `user:${userId}`, max: LIVE_OPEN_STREAM_CAPS.perUser };
  return { key: `address:${addressKey(clientAddress(request))}`, max: LIVE_OPEN_STREAM_CAPS.perAddress };
}
