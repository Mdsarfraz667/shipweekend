import { UNSUBSCRIBE_PAGE_SOURCE } from "@/config/email";
import { createLogger } from "@/lib/logger";
import { readBodyCapped } from "@/lib/read-body";
import { requestIdOf } from "@/lib/request-id";
import { limitInvalidToken } from "@/server/email/unsubscribe-limit";
import { retryAfterHeader } from "@/server/rate-limit/guard";
import { unsubscribeByToken } from "@/server/services/email-preference";

/*
 * The only write behind an unsubscribe link (docs/DECISIONS.md D-033). POST only, so a mail
 * scanner that opens links cannot unsubscribe anyone. The signed token is the permission:
 * no session, cookie or CSRF token. Two callers:
 *   - the confirm button on /unsubscribe → 303 back to that page, which reads the new state;
 *   - a mail provider's one-click POST (RFC 8058) → a plain answer, as redirects are not allowed.
 * Wrong tokens are limited per address, valid ones never (D-030).
 */

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 4_096;

function plain(status: number, message: string, headers: Record<string, string> = {}): Response {
  return new Response(message, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}

export async function POST(request: Request): Promise<Response> {
  const token = new URL(request.url).searchParams.get("token") ?? "";
  try {
    const limited = await limitInvalidToken(token, request.headers);
    if (!limited.ok) return plain(429, limited.error.message, retryAfterHeader(limited));

    const body = await readBodyCapped(request, MAX_BODY_BYTES);
    if (!body.ok) return plain(413, "Request too large.");
    const fromPage = new URLSearchParams(new TextDecoder().decode(body.bytes)).get("source") === UNSUBSCRIBE_PAGE_SOURCE;

    const result = await unsubscribeByToken(token);
    if (fromPage) {
      // Relative, so the Host header never decides where the browser goes.
      // A refused token is not echoed: it can be any text of any length.
      const location = result.ok ? `/unsubscribe?token=${encodeURIComponent(token)}` : "/unsubscribe";
      return new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });
    }
    return result.ok ? plain(200, "Emails are off.") : plain(400, result.error.message);
  } catch (error) {
    createLogger("email", { requestId: requestIdOf(request) }).error("unsubscribe failed", { error });
    return plain(500, "Something went wrong. Please try again.");
  }
}
