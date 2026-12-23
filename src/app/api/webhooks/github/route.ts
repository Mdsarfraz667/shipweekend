import { githubWebhookSecret, trustedProxyHops } from "@/config/env";
import { RATE_LIMITS } from "@/config/rate-limits";
import { WEBHOOK_LIMITS } from "@/config/webhooks";
import { clientIp } from "@/lib/client-ip";
import {
  isValidDeliveryId,
  parseGithubDelivery,
  toGithubWebhookEvent,
  verifyGithubSignature,
} from "@/lib/github-webhook";
import { readBodyCapped } from "@/lib/read-body";
import { enforceRateLimit, retryAfterHeader } from "@/server/rate-limit/guard";
import { recordRepoEvent } from "@/server/services/repo-events";

/*
 * POST /api/webhooks/github (F-16, docs/DECISIONS.md D-024).
 * No session, cookies or CSRF token: the HMAC signature is the authentication. The
 * proxy matcher skips /api, so nothing redirects. This route never calls GitHub.
 * Order of checks: secret → rate limit per address (D-030) → size → signature (raw bytes) → event → JSON + Zod → team → insert.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LOG = "[webhook:github]";

function reply(status: number, body: Record<string, string>, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

const noContent = (): Response => new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request): Promise<Response> {
  const secret = githubWebhookSecret();
  if (!secret) {
    console.warn(LOG, "delivery refused: GITHUB_WEBHOOK_SECRET is not configured");
    return reply(503, { error: "Webhook is not configured." });
  }

  const limited = await enforceRateLimit(RATE_LIMITS.webhook, clientIp(request.headers, trustedProxyHops()), new Date());
  if (!limited.ok) return reply(429, { error: "Too many requests." }, retryAfterHeader(limited));

  const body = await readBodyCapped(request, WEBHOOK_LIMITS.maxBodyBytes);
  if (!body.ok) return reply(413, { error: "Payload too large." });

  if (!verifyGithubSignature(body.bytes, request.headers.get("x-hub-signature-256"), secret)) {
    console.warn(LOG, "delivery refused: missing or invalid signature");
    return reply(401, { error: "Invalid signature." });
  }

  const event = toGithubWebhookEvent(request.headers.get("x-github-event"));
  if (!event) return noContent();

  const deliveryId = request.headers.get("x-github-delivery");
  if (!isValidDeliveryId(deliveryId)) return reply(400, { error: "Invalid delivery id." });

  const parsed = parseGithubDelivery(event, new TextDecoder().decode(body.bytes));
  if (parsed.kind === "invalid") {
    console.warn(LOG, "delivery refused: payload does not match the schema", deliveryId, event);
    return reply(400, { error: "Invalid payload." });
  }
  if (parsed.kind === "ignored") return noContent();

  try {
    const result = await recordRepoEvent({ deliveryId, repoUrl: parsed.repoUrl, event: parsed.event }, { now: () => new Date() });
    if (!result.ok) return reply(400, { error: "Invalid payload." });
    if (result.data.status === "no-team") return reply(202, { status: "ignored" });
    if (result.data.status === "duplicate") return reply(200, { status: "duplicate" });
    return reply(201, { status: "recorded" });
  } catch (error) {
    // Name and code only: never the payload, the headers or the secret.
    const code = typeof error === "object" && error && "code" in error ? String(error.code) : "";
    console.error(LOG, "could not record delivery", deliveryId, error instanceof Error ? error.name : "unknown", code);
    return reply(500, { error: "Internal error." });
  }
}

function methodNotAllowed(): Response {
  return Response.json(
    { error: "Method not allowed." },
    { status: 405, headers: { Allow: "POST", "Cache-Control": "no-store" } },
  );
}

export const GET = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
