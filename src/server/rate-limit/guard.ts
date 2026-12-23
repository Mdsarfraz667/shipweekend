import "server-only";
import type { RateLimitRule } from "@/config/rate-limits";
import { rateLimitKey, tooManyMessage } from "@/lib/rate-limit";
import { createLogger } from "@/lib/logger";
import type { AppError } from "@/server/result";
import { describeDbError } from "@/server/db-error";
import { postgresRateLimiter, type RateLimiter } from "./limiter";

const log = createLogger("rate-limit");

/** The failure can be returned as it is from any service that returns a `Result`. */
export type RateLimitCheck = { ok: true } | { ok: false; error: AppError; retryAfterSeconds?: number };

/**
 * The one check every limited entry point calls. `subject` is the signed-in user's id or
 * clientIp(). When the limiter itself fails, `rule.onError` decides, and it is logged.
 */
export async function enforceRateLimit(
  rule: RateLimitRule,
  subject: string,
  now: Date,
  limiter: RateLimiter = postgresRateLimiter,
): Promise<RateLimitCheck> {
  try {
    const decision = await limiter.limit(rateLimitKey(rule, subject), rule, now);
    if (decision.allowed) return { ok: true };
    const { retryAfterSeconds } = decision;
    return { ok: false, error: { code: "RATE_LIMITED", message: tooManyMessage(rule, retryAfterSeconds) }, retryAfterSeconds };
  } catch (error) {
    log.error("check failed", { rule: rule.name, onError: rule.onError, ...describeDbError(error) });
    if (rule.onError === "allow") return { ok: true };
    return { ok: false, error: { code: "INTERNAL", message: "Something went wrong. Please try again." } };
  }
}

/** The Retry-After header for a 429 answer. */
export function retryAfterHeader(check: { retryAfterSeconds?: number }): Record<string, string> {
  return check.retryAfterSeconds === undefined ? {} : { "Retry-After": String(check.retryAfterSeconds) };
}
