import { createTeamVersionHandler } from "@/server/live/handler";

/*
 * GET /api/teams/[id]/live/version (docs/DECISIONS.md D-029).
 * The version string of the live stream as one short JSON answer: `{ "version": "…" }`.
 * The team page polls it when its stream cannot stay open. Same access rule as the stream;
 * no team content, nothing can be written.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = createTeamVersionHandler();
