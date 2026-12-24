import type { NextRequest } from "next/server";
import { handlers, TEST_LOGIN_PROVIDER_ID } from "@/auth";
import { isTestLoginEnabled } from "@/config/env";
import { RATE_LIMITS, type RateLimitRule } from "@/config/rate-limits";
import { clientSubject } from "@/server/rate-limit/client-subject";
import { enforceRateLimit, retryAfterHeader } from "@/server/rate-limit/guard";

/*
 * Auth.js over HTTP, with the sign-in limits of D-030 in front. The forms on /signin do
 * not come through here (signIn() calls Auth.js in process), so src/server/auth/actions.ts
 * applies the same rules; one sign-in start is counted once, whichever way it came.
 *
 * Only requests with the cookie Auth.js needs are counted. Without it Auth.js refuses before
 * it calls GitHub. Its cookies are SameSite=Lax, so images and forms on other websites do not
 * carry them: such a page cannot use up the budget of everybody behind its visitor's address.
 */

type Context = RouteContext<"/api/auth/[...nextauth]">;
type Handler = (request: NextRequest) => Promise<Response>;

/** Names in @auth/core 0.41 (lib/utils/cookie.js); the prefixed ones are used over HTTPS. */
const PKCE_COOKIES = ["authjs.pkce.code_verifier", "__Secure-authjs.pkce.code_verifier"];
const CSRF_COOKIES = ["authjs.csrf-token", "__Host-authjs.csrf-token"];

function hasCookie(request: Request, names: readonly string[]): boolean {
  const sent = (request.headers.get("cookie") ?? "").split(";").map((pair) => pair.split("=")[0]?.trim() ?? "");
  return names.some((name) => sent.includes(name));
}

type Limited = { rule: RateLimitRule; cookies: readonly string[] };

/** Starting a sign-in and coming back from the provider. Session, CSRF and sign-out are not limited. */
function ruleFor(method: string, [action, provider]: string[]): Limited | null {
  // An `if` of its own around the build kind: the compiler then drops the import too (D-032).
  if (process.env.APP_BUILD_KIND !== "production") {
    if (action === "callback" && provider === TEST_LOGIN_PROVIDER_ID && isTestLoginEnabled()) {
      return { rule: RATE_LIMITS.testSignIn, cookies: CSRF_COOKIES };
    }
  }
  if (action === "callback") return { rule: RATE_LIMITS.signInCallback, cookies: PKCE_COOKIES };
  return action === "signin" && method === "POST" ? { rule: RATE_LIMITS.signInStart, cookies: CSRF_COOKIES } : null;
}

function limitSignIn(handler: Handler) {
  return async function handle(request: NextRequest, context: Context): Promise<Response> {
    const limit = ruleFor(request.method, (await context.params).nextauth);
    if (!limit || !hasCookie(request, limit.cookies)) return handler(request);
    const limited = await enforceRateLimit(limit.rule, clientSubject(request.headers), new Date());
    if (limited.ok) return handler(request);
    // Plain text: a person coming back from GitHub sees this page.
    return new Response(limited.error.message, {
      status: 429,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...retryAfterHeader(limited) },
    });
  };
}

export const GET = limitSignIn(handlers.GET);
export const POST = limitSignIn(handlers.POST);
