import { createTeamLiveHandler } from "@/server/live/handler";

/*
 * GET /api/teams/[id]/live (F-17, docs/DECISIONS.md D-025).
 * A Server-Sent Events stream that sends only an opaque version string when the team's
 * data changed. Public like the team page; the proxy matcher skips /api. Nothing can be
 * written through it. Limits live in src/config/live.ts.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = createTeamLiveHandler();
