import type { NextRequest } from "next/server";
import { handlers, TEST_LOGIN_PROVIDER_ID } from "@/auth";
import { isTestLoginEnabled, trustedProxyHops } from "@/config/env";
import { RATE_LIMITS, type RateLimitRule } from "@/config/rate-limits";
import { clientIp } from "@/lib/client-ip";
import { enforceRateLimit, retryAfterHeader } from "@/server/rate-limit/guard";

/*
 * Auth.js over HTTP, with the sign-in limits of D-030 in front. The forms on /signin do
 * not come through here (signIn() calls Auth.js in process), so src/server/auth/actions.ts
 * applies the same rules; one sign-in start is counted once, whichever way it came.
 */

type Context = RouteContext<"/api/auth/[...nextauth]">;
type Handler = (request: NextRequest) => Promise<Response>;

/** Starting a sign-in and coming back from the provider. Session, CSRF and sign-out are not limited. */
function ruleFor(method: string, [action, provider]: string[]): RateLimitRule | null {
  if (action === "callback") {
    return provider === TEST_LOGIN_PROVIDER_ID && isTestLoginEnabled() ? RATE_LIMITS.testSignIn : RATE_LIMITS.signInCallback;
  }
  return action === "signin" && method === "POST" ? RATE_LIMITS.signInStart : null;
}

function limitSignIn(handler: Handler) {
  return async function handle(request: NextRequest, context: Context): Promise<Response> {
    const rule = ruleFor(request.method, (await context.params).nextauth);
    if (!rule) return handler(request);
    const limited = await enforceRateLimit(rule, clientIp(request.headers, trustedProxyHops()), new Date());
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
