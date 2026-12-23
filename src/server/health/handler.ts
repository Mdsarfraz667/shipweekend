import "server-only";
import { HEALTH_CHECK_STALE_MS, HEALTH_CHECK_TIMEOUT_MS } from "@/config/health";
import { createLogger } from "@/lib/logger";
import { requestIdOf } from "@/lib/request-id";
import { db } from "@/server/db";

export type HealthHandlerOptions = {
  /** Injected in tests to force a failure or a hang. */
  checkDatabase?: () => Promise<unknown>;
  timeoutMs?: number;
  staleMs?: number;
};

const HEADERS_NO_STORE = { "Cache-Control": "no-store" } as const;

const selectOne = (): Promise<unknown> => db.$queryRaw`SELECT 1`;

/** No stack: during an outage this is logged once per probe. */
function describe(error: unknown): { reason: string; code?: unknown } {
  if (!(error instanceof Error)) return { reason: "unknown" };
  return { reason: error.message.trim(), code: "code" in error ? error.code : undefined };
}

/** Rejects when `work` takes longer than `ms`; `work` itself is not cancelled. */
async function withTimeout(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms);
  });
  try {
    await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Joins a query that is still running (until it is stale) instead of starting another. */
function shareRunning(check: () => Promise<unknown>, staleMs: number): () => Promise<unknown> {
  let running: { work: Promise<unknown>; startedAt: number } | null = null;
  return () => {
    if (running && Date.now() - running.startedAt < staleMs) return running.work;
    const current = { work: Promise.resolve().then(check), startedAt: Date.now() };
    running = current;
    const clear = () => {
      if (running === current) running = null;
    };
    current.work.then(clear, clear);
    return current.work;
  };
}

/**
 * GET /health: 200 when the database answers, 503 when it fails or is too slow. Public, so
 * the body says only ok/fail and the time; the reason goes to the server log.
 */
export function createHealthHandler(options: HealthHandlerOptions = {}) {
  const timeoutMs = options.timeoutMs ?? HEALTH_CHECK_TIMEOUT_MS;
  const check = shareRunning(options.checkDatabase ?? selectOne, options.staleMs ?? HEALTH_CHECK_STALE_MS);

  return async function GET(request: Request): Promise<Response> {
    let healthy = true;
    try {
      await withTimeout(check(), timeoutMs);
    } catch (error) {
      healthy = false;
      createLogger("health", { requestId: requestIdOf(request) }).warn("database check failed", describe(error));
    }
    return Response.json(
      {
        status: healthy ? "ok" : "unavailable",
        checks: { database: healthy ? "ok" : "fail" },
        timestamp: new Date().toISOString(),
      },
      { status: healthy ? 200 : 503, headers: HEADERS_NO_STORE },
    );
  };
}
