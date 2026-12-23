import "server-only";
import type { Deps } from "@/server/deps";
import { err, ok, type Result } from "@/server/result";
import { checkGate } from "./check";

/**
 * Guard for gated actions (createIdea, requestToJoin). Call it on the server
 * with the session user's id, never an id from the client.
 *
 * - fresh PASSED → ok; fresh FAILED → GATE_FAILED (no GitHub call)
 * - ERROR from the last minute → GATE_ERROR (no GitHub call)
 * - UNCHECKED / stale / older ERROR → one check through `deps.github`, then
 *   ok / GATE_FAILED / GATE_ERROR. ERROR never lets the action through.
 * - too many such checks → RATE_LIMITED
 * - unknown user → UNAUTHENTICATED
 */
export async function requireEligibleDeveloper(userId: string, deps: Deps): Promise<Result<void>> {
  const result = await checkGate(userId, deps);
  if (!result.ok) return err(result.error.code, result.error.message);

  switch (result.data.status) {
    case "PASSED":
      return ok();
    case "FAILED":
      return err("GATE_FAILED", "Your GitHub account does not meet the experience requirements yet.");
    default:
      return err("GATE_ERROR", "We could not verify your GitHub experience right now. Please try again.");
  }
}
