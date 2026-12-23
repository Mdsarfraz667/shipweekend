import "server-only";
import { z } from "zod";
import { LIVE_STREAM_LIMITS, type LiveStreamLimits } from "@/config/live";
import { createLogger } from "@/lib/logger";
import { requestIdOf } from "@/lib/request-id";
import { getTeamLiveVersion } from "@/server/queries/live";
import { createTeamLiveStream } from "./team-stream";

/** Longest accepted team id (cuid ids are ~25 characters; seeded test ids are longer). */
const TEAM_ID_MAX = 64;

/** Team ids are cuids (or test ids): letters, digits, "_" and "-" only. */
export const liveTeamIdSchema = z
  .string()
  .min(1)
  .max(TEAM_ID_MAX)
  .regex(/^[A-Za-z0-9_-]+$/);

export type LiveRouteContext = { params: Promise<{ id: string }> };

export type TeamLiveHandlerOptions = {
  limits?: LiveStreamLimits;
  /** Injected in tests to count or fail checks. */
  loadVersion?: (teamId: string) => Promise<string | null>;
};

const HEADERS_NO_STORE = { "Cache-Control": "no-store" } as const;

function notFound(): Response {
  return Response.json({ error: "Team not found." }, { status: 404, headers: HEADERS_NO_STORE });
}

/** Error name and code only: never the message, which could quote data. */
function describeError(error: unknown): { errorName: string; code?: string } {
  const errorName = error instanceof Error ? error.name : "unknown";
  const code = typeof error === "object" && error && "code" in error ? String(error.code) : undefined;
  return { errorName, code };
}

/**
 * GET /api/teams/[id]/live (F-17, D-025). Public like the team page: no session. Sends
 * only an opaque version string; the page re-renders itself through router.refresh(),
 * so every permission rule of the page still applies.
 */
export function createTeamLiveHandler(options: TeamLiveHandlerOptions = {}) {
  const limits = options.limits ?? LIVE_STREAM_LIMITS;
  const loadVersion = options.loadVersion ?? getTeamLiveVersion;

  return async function GET(request: Request, context: LiveRouteContext): Promise<Response> {
    const parsed = liveTeamIdSchema.safeParse((await context.params).id);
    if (!parsed.success) return notFound();
    const teamId = parsed.data;
    const log = createLogger("live", { requestId: requestIdOf(request), teamId });

    let firstVersion: string | null;
    try {
      firstVersion = await loadVersion(teamId);
    } catch (error) {
      log.error("could not read the first version", describeError(error));
      return Response.json({ error: "Internal error." }, { status: 500, headers: HEADERS_NO_STORE });
    }
    if (firstVersion === null) return notFound();

    const body = createTeamLiveStream({
      firstVersion,
      loadVersion: () => loadVersion(teamId),
      limits,
      signal: request.signal,
      onError: (error) => log.error("version check failed, closing the stream", describeError(error)),
    });
    return new Response(body, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
        Connection: "keep-alive",
        // Tells nginx-style proxies not to buffer the stream.
        "X-Accel-Buffering": "no",
      },
    });
  };
}
