import "server-only";
import { GATE_THRESHOLDS } from "@/config/gate";
import { RATE_LIMITS } from "@/config/rate-limits";
import { db } from "@/server/db";
import type { Deps } from "@/server/deps";
import { enforceRateLimit } from "@/server/rate-limit/guard";
import type { AppError } from "@/server/result";
import { checkGate, type GateView } from "./check";

export type RecheckResult =
  | { ok: true; data: GateView }
  | { ok: false; error: AppError; retryAfterSeconds?: number };

/** Seconds left before another check is allowed; 0 when allowed. */
export function cooldownRemainingSeconds(lastCheckedAt: Date | null, now: Date): number {
  if (!lastCheckedAt) return 0;
  const elapsedMs = now.getTime() - lastCheckedAt.getTime();
  const remainingMs = GATE_THRESHOLDS.recheckCooldownSeconds * 1000 - elapsedMs;
  return remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0;
}

/**
 * The user's "Re-check" button: forces a fresh GitHub check, at most once per
 * cooldown window (recheckCooldownSeconds) measured from the last check
 * attempt (gateCheckedAt is written on success and on ERROR), and at most
 * RATE_LIMITS.gateRecheck times per window.
 */
export async function recheckGateForUser(userId: string, deps: Deps): Promise<RecheckResult> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { gateCheckedAt: true } });
  if (!user) return { ok: false, error: { code: "UNAUTHENTICATED", message: "Please sign in again." } };

  const wait = cooldownRemainingSeconds(user.gateCheckedAt, deps.now());
  if (wait > 0) {
    return {
      ok: false,
      error: {
        code: "RATE_LIMITED",
        message: `You checked recently. You can check again in ${wait} ${wait === 1 ? "second" : "seconds"}.`,
      },
      retryAfterSeconds: wait,
    };
  }
  // Atomic, unlike the cooldown above: parallel clicks cannot all reach GitHub.
  const limited = await enforceRateLimit(RATE_LIMITS.gateRecheck, userId, deps.now());
  if (!limited.ok) return limited;
  return checkGate(userId, deps, { force: true });
}
