import "server-only";
import { GATE_THRESHOLDS } from "@/config/gate";
import { db } from "@/server/db";
import type { Deps } from "@/server/deps";
import { err, ok, type Result } from "@/server/result";

const HOUR_MS = 60 * 60 * 1000;

/**
 * Guard for gated actions (createIdea, requestToJoin).
 *
 * Minimal foundation version: trusts the stored result only. ok when the stored
 * status is PASSED and younger than the cache window. The gate feature (3) adds
 * the refresh through `deps.github` when the result is missing or stale; the
 * signature stays the same.
 */
export async function requireEligibleDeveloper(userId: string, deps: Deps): Promise<Result<void>> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { gateStatus: true, gateCheckedAt: true },
  });
  if (!user) return err("UNAUTHENTICATED", "Please sign in again.");

  if (user.gateStatus === "FAILED") {
    return err("GATE_FAILED", "Your GitHub account does not meet the experience requirements yet.");
  }

  const fresh =
    user.gateCheckedAt !== null &&
    deps.now().getTime() - user.gateCheckedAt.getTime() < GATE_THRESHOLDS.cacheHours * HOUR_MS;

  if (user.gateStatus === "PASSED" && fresh) return ok();

  return err("GATE_ERROR", "We could not verify your GitHub experience right now. Please try again.");
}
