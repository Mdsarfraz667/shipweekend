/*
 * GET /health/live (docs/DECISIONS.md D-031): is the process answering at all? Never
 * touches the database, so a host that restarts instances on failure does not restart
 * healthy ones during a database outage.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(): Response {
  return Response.json(
    { status: "ok", timestamp: new Date().toISOString() },
    { headers: { "Cache-Control": "no-store" } },
  );
}
