import { githubWebhookSecret } from "@/config/env";
import { RATE_LIMITS } from "@/config/rate-limits";
import { WEBHOOK_LIMITS } from "@/config/webhooks";
import {
  isValidDeliveryId,
  parseGithubDelivery,
  toGithubWebhookEvent,
  verifyGithubSignature,
} from "@/lib/github-webhook";
import { createLogger, type Logger } from "@/lib/logger";
import { readBodyCapped } from "@/lib/read-body";
import { requestIdOf } from "@/lib/request-id";
import { clientSubject } from "@/server/rate-limit/client-subject";
import { enforceRateLimit, retryAfterHeader } from "@/server/rate-limit/guard";
import { recordRepoEvent } from "@/server/services/repo-events";

/*
 * POST /api/webhooks/github (F-16, docs/DECISIONS.md D-024).
 * No session, cookies or CSRF token: the HMAC signature is the authentication. The
 * proxy matcher skips /api, so nothing redirects. This route never calls GitHub.
 * Order of checks: rate limit per address (D-030) → secret → size → signature (raw bytes) → event → JSON + Zod → team → insert.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function reply(status: number, body: Record<string, string>, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

function refuse(log: Logger, status: number, error: string, why: { reason: string; event?: string }): Response {
  log.warn("delivery refused", why);
  return reply(status, { error });
}

const noContent = (): Response => new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request): Promise<Response> {
  const log = createLogger("webhook", { requestId: requestIdOf(request) });
  // The guard logs refusals, at most once a minute: a line for each would be the flood itself.
  const limited = await enforceRateLimit(RATE_LIMITS.webhook, clientSubject(request.headers), new Date());
  if (!limited.ok) return reply(429, { error: "Too many requests." }, retryAfterHeader(limited));

  const secret = githubWebhookSecret();
  if (!secret) {
    log.warn("delivery refused", { reason: "GITHUB_WEBHOOK_SECRET is not configured" });
    return reply(503, { error: "Webhook is not configured." });
  }

  const body = await readBodyCapped(request, WEBHOOK_LIMITS.maxBodyBytes);
  if (!body.ok) return refuse(log, 413, "Payload too large.", { reason: "body too large" });

  if (!verifyGithubSignature(body.bytes, request.headers.get("x-hub-signature-256"), secret)) {
    log.warn("delivery refused", { reason: "missing or invalid signature" });
    return reply(401, { error: "Invalid signature." });
  }

  const event = toGithubWebhookEvent(request.headers.get("x-github-event"));
  if (!event) return noContent();

  const deliveryId = request.headers.get("x-github-delivery");
  if (!isValidDeliveryId(deliveryId)) return refuse(log, 400, "Invalid delivery id.", { reason: "invalid delivery id", event });

  const parsed = parseGithubDelivery(event, new TextDecoder().decode(body.bytes));
  if (parsed.kind === "invalid") {
    log.warn("delivery refused", { reason: "payload does not match the schema", deliveryId, event });
    return reply(400, { error: "Invalid payload." });
  }
  if (parsed.kind === "ignored") return noContent();

  try {
    const result = await recordRepoEvent({ deliveryId, repoUrl: parsed.repoUrl, event: parsed.event }, { now: () => new Date() });
    log[result.ok ? "info" : "warn"](result.ok ? "delivery accepted" : "delivery refused", {
      deliveryId,
      event,
      ...(result.ok ? { outcome: result.data.status } : { reason: result.error.code }),
    });
    // 503 and not 400: the delivery is fine and can be redelivered from GitHub's webhook page.
    if (!result.ok && result.error.code === "CONFLICT") return reply(503, { error: "Busy. Please redeliver." });
    if (!result.ok) return reply(400, { error: "Invalid payload." });
    if (result.data.status === "no-team") return reply(202, { status: "ignored" });
    if (result.data.status === "duplicate") return reply(200, { status: "duplicate" });
    return reply(201, { status: "recorded" });
  } catch (error) {
    // Name and code only: never the payload, the headers or the secret.
    const code = typeof error === "object" && error && "code" in error ? String(error.code) : undefined;
    log.error("could not record delivery", { deliveryId, errorName: error instanceof Error ? error.name : "unknown", code });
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
