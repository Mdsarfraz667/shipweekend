import "server-only";
import { RATE_LIMIT_MEMORY_MAX_KEYS } from "@/config/rate-limits";
import { secondsUntil } from "@/lib/rate-limit";
import type { RateLimiter } from "./limiter";

type Window = { count: number; endsAt: number };

/**
 * The same fixed window as the PostgreSQL limiter, counted in this server process only, for
 * routes whose work is cheaper than a database write (D-030). With several processes or
 * serverless instances the limit applies in each of them, and a restart forgets everything.
 */
export function createMemoryRateLimiter(maxKeys = RATE_LIMIT_MEMORY_MAX_KEYS): RateLimiter & { size(): number } {
  // In the order the windows started, so the first ones are the oldest.
  const windows = new Map<string, Window>();

  /** Drops ended windows from the front, then the oldest ones while there is no room for one more. */
  function makeRoom(nowMs: number): void {
    for (const [key, { endsAt }] of windows) {
      if (endsAt > nowMs && windows.size < maxKeys) return;
      windows.delete(key);
    }
  }

  return {
    async limit(key, rule, now) {
      const nowMs = now.getTime();
      const current = windows.get(key);
      if (!current || current.endsAt <= nowMs) {
        windows.delete(key);
        makeRoom(nowMs);
        windows.set(key, { count: 1, endsAt: nowMs + rule.windowSeconds * 1000 });
        return { allowed: true };
      }
      if (current.count >= rule.limit) {
        return { allowed: false, retryAfterSeconds: secondsUntil(new Date(current.endsAt), now) };
      }
      windows.set(key, { ...current, count: current.count + 1 });
      return { allowed: true };
    },
    size: () => windows.size,
  };
}
