import { NextResponse, type NextRequest } from "next/server";

/** Must match PATHNAME_HEADER in src/server/auth/session.ts (kept separate: no server-only imports here). */
const PATHNAME_HEADER = "x-shipweekend-path";

const SESSION_COOKIE_PREFIXES = ["authjs.session-token", "__Secure-authjs.session-token"];

/** Paths that need a signed-in user. The real check is requireUser() in the page/action. */
export function isProtectedPath(pathname: string): boolean {
  return (
    pathname === "/onboarding" ||
    pathname === "/notifications" ||
    pathname === "/settings" ||
    pathname.startsWith("/settings/") ||
    pathname === "/ideas/new" ||
    pathname === "/dashboard" ||
    /^\/ideas\/[^/]+\/edit$/.test(pathname)
  );
}

function hasSessionCookie(request: NextRequest): boolean {
  return request.cookies
    .getAll()
    .some(({ name }) => SESSION_COOKIE_PREFIXES.some((prefix) => name.startsWith(prefix)));
}

/**
 * Optimistic check only: redirects visitors without a session cookie away from
 * protected pages, and passes the current path to server code so requireUser()
 * can build the callbackUrl.
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const path = `${pathname}${search}`;

  if (isProtectedPath(pathname) && !hasSessionCookie(request)) {
    const url = new URL("/signin", request.url);
    url.searchParams.set("callbackUrl", path);
    return NextResponse.redirect(url);
  }

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(PATHNAME_HEADER, path);
  return NextResponse.next({ request: { headers: requestHeaders } });
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|svg|ico|webp)$).*)"],
};
