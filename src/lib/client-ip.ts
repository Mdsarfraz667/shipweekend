import { isIP } from "node:net";

/** Used when no address can be read. All such clients share one budget. */
export const UNKNOWN_CLIENT = "unknown";

const IPV6_GROUPS = 8;
/** One home or server usually gets a whole /64, so single IPv6 addresses are free to change. */
const IPV6_NETWORK_GROUPS = 4;

/** "1.2.3.4:5678" → "1.2.3.4", "[::1]:443" → "::1", "fe80::1%en0" → "fe80::1". */
function stripPortAndZone(raw: string): string {
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(raw);
  const address = bracketed?.[1] ?? raw.replace(/^(\d+\.\d+\.\d+\.\d+):\d+$/, "$1");
  return address.replace(/%.*$/, "");
}

/** IPv6 groups in lower case with "::" written out. `ip` must be valid. */
function ipv6Groups(ip: string): string[] {
  const canonical = new URL(`http://[${ip}]`).hostname.slice(1, -1);
  const [head = "", tail] = canonical.split("::");
  const left = head ? head.split(":") : [];
  if (tail === undefined) return left;
  const right = tail ? tail.split(":") : [];
  return [...left, ...Array<string>(IPV6_GROUPS - left.length - right.length).fill("0"), ...right];
}

/** The IPv4 address inside "::ffff:a.b.c.d", or null for any other IPv6 address. */
function mappedIpv4(groups: string[]): string | null {
  if (groups.slice(0, 5).some((group) => group !== "0") || groups[5] !== "ffff") return null;
  return groups
    .slice(6)
    .flatMap((group) => [parseInt(group, 16) >> 8, parseInt(group, 16) & 0xff])
    .join(".");
}

function normalise(raw: string): string {
  const ip = stripPortAndZone(raw);
  const version = isIP(ip);
  if (version === 0) return UNKNOWN_CLIENT;
  if (version === 4) return ip;
  const groups = ipv6Groups(ip);
  return mappedIpv4(groups) ?? `${groups.slice(0, IPV6_NETWORK_GROUPS).join(":")}::/64`;
}

/**
 * The client's address, for rate limiting only: never use it to decide who someone is.
 *
 * Each proxy appends the address it saw to X-Forwarded-For, so only the last `proxyHops`
 * entries were written by our own proxies; everything before them is whatever the client
 * sent. The client is the first of those trusted entries.
 *
 * TRUST ASSUMPTION: the app is reachable only through proxies that set or append this
 * header. If clients can reach Next.js directly they can write any address: Next.js fills
 * the header from the socket only when it is missing.
 */
export function clientIp(headers: Pick<Headers, "get">, proxyHops: number): string {
  const entries = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
  const client = entries[Math.max(0, entries.length - proxyHops)];
  return client === undefined ? UNKNOWN_CLIENT : normalise(client);
}
