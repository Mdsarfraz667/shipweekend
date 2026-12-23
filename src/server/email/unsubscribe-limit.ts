import "server-only";
import { RATE_LIMITS } from "@/config/rate-limits";
import { clientSubject } from "@/server/rate-limit/client-subject";
import { enforceRateLimit, type RateLimitCheck } from "@/server/rate-limit/guard";
import { createMemoryRateLimiter } from "@/server/rate-limit/memory-limiter";
import { isValidUnsubscribeToken } from "@/server/services/email-preference";

/** In memory: a wrong token is refused without the database, so counting must not need it (D-030). */
export const invalidTokenLimiter = createMemoryRateLimiter();

/**
 * Counts requests with a wrong token per client address. A valid token is never counted or
 * refused, whatever its address sent before: mail scanners open links too, and an
 * unsubscribe link must always work.
 */
export async function limitInvalidToken(token: unknown, headers: Pick<Headers, "get">): Promise<RateLimitCheck> {
  if (isValidUnsubscribeToken(token)) return { ok: true };
  return enforceRateLimit(RATE_LIMITS.unsubscribeInvalid, clientSubject(headers), new Date(), invalidTokenLimiter);
}
