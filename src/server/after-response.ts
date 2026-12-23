import "server-only";
import { after } from "next/server";

/**
 * Runs `task` once the response has been sent, so the user never waits for it. Best effort:
 * it runs in this process and is not retried. The task must handle its own errors.
 */
export function runAfterResponse(task: () => Promise<void>): void {
  try {
    after(task);
  } catch {
    // Outside a request scope `after` is unavailable: run it detached instead.
    void task();
  }
}
