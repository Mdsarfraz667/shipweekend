import "server-only";
import { HEALTH_CHECK_TIMEOUT_MS, HEALTH_LOG_INTERVAL_MS } from "@/config/health";
import { createLogger } from "@/lib/logger";
import { requestIdOf } from "@/lib/request-id";
import { db } from "@/server/db";

export type HealthHandlerOptions = {
  /** Injected in tests to force a failure or a hang. */
  checkDatabase?: () => Promise<unknown>;
  timeoutMs?: number;
  logIntervalMs?: number;
};

const HEADERS_NO_STORE = { "Cache-Control": "no-store" } as const;

const selectOne = (): Promise<unknown> => db.$queryRaw`SELECT 1`;

/** No stack: the query is always the same one. */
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

/**
 * Joins the query that is still running instead of starting another, so all probes together
 * never hold more than one pooled connection. It always ends: DB_TIMEOUTS bounds the wait for
 * a connection and the query itself, also when the server stops answering.
 */
function shareRunning(check: () => Promise<unknown>): () => Promise<unknown> {
  let running: Promise<unknown> | null = null;
  return () => {
    if (running) return running;
    const current = Promise.resolve().then(check);
    running = current;
    const clear = () => {
      running = null;
    };
    current.then(clear, clear);
    return current;
  };
}

/** Logs ok → failing, failing → ok, and at most one line per interval in between. */
function createChangeLog(intervalMs: number) {
  let failing = false;
  let loggedAt = 0;
  return {
    ok(request: Request): void {
      if (!failing) return;
      failing = false;
      createLogger("health", { requestId: requestIdOf(request) }).info("database check recovered");
    },
    failed(request: Request, error: unknown): void {
      if (failing && Date.now() - loggedAt < intervalMs) return;
      const message = failing ? "database check still failing" : "database check failed";
      failing = true;
      loggedAt = Date.now();
      createLogger("health", { requestId: requestIdOf(request) }).warn(message, describe(error));
    },
  };
}

/**
 * GET /health: 200 when the database answers, 503 when it fails or is too slow. Public, so
 * the body says only ok/fail and the time; the reason goes to the server log.
 */
export function createHealthHandler(options: HealthHandlerOptions = {}) {
  const timeoutMs = options.timeoutMs ?? HEALTH_CHECK_TIMEOUT_MS;
  const check = shareRunning(options.checkDatabase ?? selectOne);
  const changes = createChangeLog(options.logIntervalMs ?? HEALTH_LOG_INTERVAL_MS);

  return async function GET(request: Request): Promise<Response> {
    let healthy = true;
    try {
      await withTimeout(check(), timeoutMs);
      changes.ok(request);
    } catch (error) {
      healthy = false;
      changes.failed(request, error);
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
