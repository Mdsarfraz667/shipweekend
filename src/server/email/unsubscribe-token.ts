import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { isPlausibleId } from "@/lib/record-id";

/*
 * The token in every unsubscribe link: "<user id>.<HMAC-SHA-256 of it>" (docs/DECISIONS.md D-033).
 * It never expires, because an old email must still unsubscribe; it can do nothing except
 * switch emails off. The key is derived from AUTH_SECRET for this one purpose, so a token
 * is never valid as anything else signed with that secret. Pure (no server-only import):
 * the Playwright spec builds links with it.
 */

const KEY_PURPOSE = "shipweekend/unsubscribe/v1";
const KEY_BYTES = 32;
const SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
/** 64 (longest id) + "." + 43 (signature). Longer input is refused before it is even split. */
const MAX_TOKEN_LENGTH = 108;

function signature(userId: string, secret: string): Buffer {
  const key = Buffer.from(hkdfSync("sha256", secret, "", KEY_PURPOSE, KEY_BYTES));
  return createHmac("sha256", key).update(userId).digest();
}

export function signUnsubscribeToken(userId: string, secret: string): string {
  return `${userId}.${signature(userId, secret).toString("base64url")}`;
}

/** The user id the token was signed for, or null for anything else. Never throws and never reads the database. */
export function verifyUnsubscribeToken(token: unknown, secret: string): string | null {
  if (typeof token !== "string" || token.length > MAX_TOKEN_LENGTH) return null;
  const [userId, given, ...rest] = token.split(".");
  if (!isPlausibleId(userId) || !given || !SIGNATURE_PATTERN.test(given) || rest.length > 0) return null;
  const expected = signature(userId, secret);
  const actual = Buffer.from(given, "base64url");
  return actual.length === expected.length && timingSafeEqual(actual, expected) ? userId : null;
}
