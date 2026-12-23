import "server-only";
import { createHmac, hkdfSync, randomBytes } from "node:crypto";
import { authSecret, trustedProxyHops } from "@/config/env";
import { clientIp } from "@/lib/client-ip";

/** Keeps this key apart from every other key derived from AUTH_SECRET. */
const KEY_INFO = "shipweekend/rate-limit/client-address/v1";
const KEY_BYTES = 32;
const SUBJECT_LENGTH = 32;
/** Without AUTH_SECRET nobody can sign in; the webhook still gets a limit, per process. */
const fallbackSecret = randomBytes(KEY_BYTES);

/**
 * The stored form of an address: an HMAC, so the RateLimit table and its backups hold no
 * address. A plain hash would not do: all IPv4 addresses can be tried in minutes.
 */
export function addressSubject(address: string): string {
  const key = hkdfSync("sha256", authSecret() ?? fallbackSecret, "", KEY_INFO, KEY_BYTES);
  return createHmac("sha256", Buffer.from(key)).update(address).digest("hex").slice(0, SUBJECT_LENGTH);
}

/** The subject for limits per client address (clientIp, D-030). */
export function clientSubject(headers: Pick<Headers, "get">): string {
  return addressSubject(clientIp(headers, trustedProxyHops()));
}
