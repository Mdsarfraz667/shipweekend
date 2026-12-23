import "server-only";
import { createLogger } from "@/lib/logger";
import type { Deps } from "@/server/deps";
import { checkGate } from "./check";

const log = createLogger("gate");

/**
 * Runs a fresh gate check after a GitHub sign-in. Never throws: a GitHub
 * failure is stored as ERROR by checkGate, and anything unexpected (e.g. the
 * database) is logged and swallowed so sign-in is never broken by the gate.
 */
export async function checkGateAfterSignIn(userId: string, deps: Deps): Promise<void> {
  try {
    await checkGate(userId, deps, { force: true });
  } catch (error) {
    log.error("check after sign-in failed", { userId, error });
  }
}
