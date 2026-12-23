import "server-only";
import { z } from "zod";
import { LIVE_CLIENT_TIMING, LIVE_STREAM_LIMITS, type LiveStreamLimits } from "@/config/live";
import { getTeamLiveVersion } from "@/server/queries/live";
import { createStreamLimiter, type StreamLimiter } from "./stream-limiter";
import { createTeamLiveStream } from "./team-stream";
import { liveViewerSlot } from "./viewer";

const LOG = "[live:team]";
/** Longest accepted team id (cuid ids are ~25 characters; seeded test ids are longer). */
const TEAM_ID_MAX = 64;

/** Team ids are cuids (or test ids): letters, digits, "_" and "-" only. */
export const liveTeamIdSchema = z
  .string()
  .min(1)
  .max(TEAM_ID_MAX)
  .regex(/^[A-Za-z0-9_-]+$/);

export type LiveRouteContext = { params: Promise<{ id: string }> };

export type TeamVersionHandlerOptions = {
  /** Injected in tests to count or fail checks. */
  loadVersion?: (teamId: string) => Promise<string | null>;
};

export type TeamLiveHandlerOptions = TeamVersionHandlerOptions & {
  limits?: LiveStreamLimits;
  /** Injected in tests; the app has one per server process. */
  limiter?: StreamLimiter;
};

type LiveRouteHandler = (request: Request, context: LiveRouteContext) => Promise<Response>;

const HEADERS_NO_STORE = { "Cache-Control": "no-store" } as const;

const STREAM_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-store, no-transform",
  Connection: "keep-alive",
  // Tells nginx-style proxies not to buffer the stream.
  "X-Accel-Buffering": "no",
} as const;

/** Open streams of this server process. Not shared between processes (D-029). */
const processLimiter = createStreamLimiter();

function errorAnswer(status: number, error: string, headers: Record<string, string> = {}): Response {
  return Response.json({ error }, { status, headers: { ...HEADERS_NO_STORE, ...headers } });
}

/** Error name and code only: never the message, which could quote data. */
function describeError(error: unknown): string {
  const name = error instanceof Error ? error.name : "unknown";
  const code = typeof error === "object" && error && "code" in error ? String(error.code) : "";
  return code ? `${name} ${code}` : name;
}

/**
 * The one access rule of both routes, the same as the team page's: the page is public, so
 * the team must exist and nothing else. Returns the answer to send when it does not.
 */
async function readTeamVersion(
  context: LiveRouteContext,
  loadVersion: (teamId: string) => Promise<string | null>,
): Promise<{ teamId: string; version: string } | Response> {
  const parsed = liveTeamIdSchema.safeParse((await context.params).id);
  if (!parsed.success) return errorAnswer(404, "Team not found.");
  const teamId = parsed.data;
  try {
    const version = await loadVersion(teamId);
    return version === null ? errorAnswer(404, "Team not found.") : { teamId, version };
  } catch (error) {
    console.error(LOG, "could not read the version", teamId, describeError(error));
    return errorAnswer(500, "Internal error.");
  }
}

/**
 * GET /api/teams/[id]/live (F-17, D-025). Public like the team page: the session only
 * decides whose stream cap applies (D-029). Sends only an opaque version string; the page
 * re-renders itself through router.refresh(), so every permission rule of the page still
 * applies.
 */
export function createTeamLiveHandler(options: TeamLiveHandlerOptions = {}): LiveRouteHandler {
  const { limits = LIVE_STREAM_LIMITS, loadVersion = getTeamLiveVersion, limiter = processLimiter } = options;

  return async function GET(request, context) {
    const found = await readTeamVersion(context, loadVersion);
    if (found instanceof Response) return found;
    // Next.js answers HEAD through GET and never reads the body: do not open a stream for it.
    if (request.method === "HEAD") return new Response(null, { headers: STREAM_HEADERS });

    const slot = await liveViewerSlot(request);
    const release = limiter.acquire(slot.key, slot.max);
    if (!release) {
      const retryAfter = String(Math.ceil(LIVE_CLIENT_TIMING.streamRetryMs / 1000));
      return errorAnswer(429, "Too many live streams are open.", { "Retry-After": retryAfter });
    }
    try {
      const body = createTeamLiveStream({
        firstVersion: found.version,
        loadVersion: () => loadVersion(found.teamId),
        limits,
        signal: request.signal,
        onError: (error) =>
          console.error(LOG, "version check failed, closing the stream", found.teamId, describeError(error)),
        onRelease: release,
      });
      return new Response(body, { headers: STREAM_HEADERS });
    } catch (error) {
      release();
      throw error;
    }
  };
}

/**
 * GET /api/teams/[id]/live/version (D-029): the same version as one JSON answer, for pages
 * whose stream keeps being cut off or is over the cap.
 */
export function createTeamVersionHandler(options: TeamVersionHandlerOptions = {}): LiveRouteHandler {
  const { loadVersion = getTeamLiveVersion } = options;

  return async function GET(_request, context) {
    const found = await readTeamVersion(context, loadVersion);
    if (found instanceof Response) return found;
    return Response.json({ version: found.version }, { headers: HEADERS_NO_STORE });
  };
}
