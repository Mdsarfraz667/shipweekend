import "server-only";
import { RATE_LIMIT_MEMORY_MAX_KEYS } from "@/config/rate-limits";
import { secondsUntil } from "@/lib/rate-limit";

/**
 * Keys PostgreSQL has already refused, and until when. A full window stays full until it
 * ends, so asking again would only take a connection and lock the row. The database still
 * makes every decision to refuse; losing an entry costs one more query.
 */
export function createBlockedKeys(maxKeys = RATE_LIMIT_MEMORY_MAX_KEYS) {
  const blockedUntil = new Map<string, Date>();
  return {
    secondsLeft(key: string, now: Date): number | null {
      const until = blockedUntil.get(key);
      if (!until) return null;
      if (until > now) return secondsUntil(until, now);
      blockedUntil.delete(key);
      return null;
    },
    block(key: string, until: Date): void {
      const [oldest] = blockedUntil.keys();
      if (blockedUntil.size >= maxKeys && oldest !== undefined) blockedUntil.delete(oldest);
      blockedUntil.set(key, until);
    },
    clear: () => blockedUntil.clear(),
    size: () => blockedUntil.size,
  };
}

/** One per server process. */
export const blockedKeys = createBlockedKeys();
