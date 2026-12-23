import { createTeamLiveHandler } from "@/server/live/handler";

/*
 * GET /api/teams/[id]/live (F-17, docs/DECISIONS.md D-025).
 * A Server-Sent Events stream that sends only an opaque version string when the team's
 * data changed. Public like the team page; the proxy matcher skips /api. Nothing can be
 * written through it. Limits live in src/config/live.ts. Pages that cannot keep a stream
 * open poll ./version instead (D-029).
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Seconds a host should allow; a stream ends itself earlier (LIVE_STREAM_LIMITS.maxDurationMs). */
export const maxDuration = 60;

export const GET = createTeamLiveHandler();
