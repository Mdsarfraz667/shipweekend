import "server-only";
import type { Deps } from "@/server/deps";
import { checkGate } from "./check";

/**
 * Runs a fresh gate check after a GitHub sign-in. Never throws: a GitHub
 * failure is stored as ERROR by checkGate, and anything unexpected (e.g. the
 * database) is logged and swallowed so sign-in is never broken by the gate.
 */
export async function checkGateAfterSignIn(userId: string, deps: Deps): Promise<void> {
  try {
    await checkGate(userId, deps, { force: true });
  } catch (error) {
    const name = error instanceof Error ? error.name : "Error";
    console.error("[gate] check after sign-in failed for user", userId, name);
  }
}
