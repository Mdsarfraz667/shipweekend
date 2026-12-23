import { createHealthHandler } from "@/server/health/handler";

/*
 * GET /health (docs/DECISIONS.md D-031): can this instance serve requests? Checks the
 * database; for load balancers and uptime monitors. Next.js answers HEAD from GET.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = createHealthHandler();
