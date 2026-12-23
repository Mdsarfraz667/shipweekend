import "server-only";
import { RATE_LIMIT_LOG_INTERVAL_MS } from "@/config/rate-limits";
import { createLogger, type LogFields } from "@/lib/logger";

const log = createLogger("rate-limit");

/**
 * At most one line per message and rule in each interval: a line per request would be the
 * flood the limit exists to stop. Rule names only, never the key, so the log holds no
 * address and no user id. `skipped` counts the lines left out since the last one.
 */
export function createRuleLog(intervalMs = RATE_LIMIT_LOG_INTERVAL_MS) {
  const written = new Map<string, { at: number; skipped: number }>();
  return {
    write(level: "warn" | "error", message: string, rule: string, fields: LogFields = {}): void {
      const id = `${message}:${rule}`;
      const last = written.get(id);
      if (last && Date.now() - last.at < intervalMs) {
        written.set(id, { ...last, skipped: last.skipped + 1 });
        return;
      }
      written.set(id, { at: Date.now(), skipped: 0 });
      log[level](message, { rule, skipped: last?.skipped ?? 0, ...fields });
    },
    clear: () => written.clear(),
  };
}

/** One per server process. */
export const ruleLog = createRuleLog();
