import "server-only";
import { createHmac, randomBytes } from "node:crypto";
import type { RateLimitRule } from "@/config/rate-limits";
import type { Logger } from "@/lib/logger";
import { rateLimitKey } from "@/lib/rate-limit";
import { createMemoryRateLimiter } from "./memory-limiter";

const TAG_LENGTH = 8;
/** New in every process, so a tag cannot be turned back into an address by trying them all. */
const tagSecret = randomBytes(32);

/** Tells keys apart in the log without writing down an address or a user id. */
export function keyTag(key: string): string {
  return createHmac("sha256", tagSecret).update(key).digest("hex").slice(0, TAG_LENGTH);
}

/**
 * Logs the first refusal per key per window and no more: a line for every refused request
 * would be the flood the limit exists to stop. Remembers keys in this process only.
 */
export function createRefusalLog() {
  const seen = createMemoryRateLimiter();
  return async function logRefusal(log: Logger, rule: RateLimitRule, subject: string, now: Date): Promise<void> {
    const key = rateLimitKey(rule, subject);
    const first = await seen.limit(key, { limit: 1, windowSeconds: rule.windowSeconds }, now);
    if (first.allowed) log.warn("rate limit reached", { rule: rule.name, limit: rule.limit, keyTag: keyTag(key) });
  };
}
