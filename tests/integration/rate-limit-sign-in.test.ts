import { beforeEach, describe, expect, it, vi } from "vitest";
import { RATE_LIMITS, type RateLimitRule } from "@/config/rate-limits";
import { rateLimitKey } from "@/lib/rate-limit";
import { db } from "@/server/db";
import { addressSubject } from "@/server/rate-limit/client-subject";
import { resetDb } from "../setup/reset-db";

const mocks = vi.hoisted(() => ({
  signIn: vi.fn(),
  handler: vi.fn(async () => new Response("auth.js")),
  headers: new Headers(),
}));
// next-auth needs the Next.js server to load; only our wrapper is under test here.
vi.mock("@/auth", () => ({
  handlers: { GET: mocks.handler, POST: mocks.handler },
  signIn: mocks.signIn,
  signOut: vi.fn(),
  TEST_LOGIN_PROVIDER_ID: "test-login",
}));
vi.mock("next-auth", () => ({ AuthError: class AuthError extends Error {} }));
vi.mock("next/headers", () => ({ headers: async () => mocks.headers }));

import { GET, POST } from "@/app/api/auth/[...nextauth]/route";
import { signInWithGithub, testSignIn } from "@/server/auth/actions";

const ANA = "203.0.113.7";
const BEN = "203.0.113.8";

const PKCE = "authjs.pkce.code_verifier=x";
const CSRF = "authjs.csrf-token=x";

function call(method: "GET" | "POST", path: string, ip: string, cookie = ""): Promise<Response> {
  const request = new Request(`http://localhost/api/auth/${path}`, { method, headers: { "x-forwarded-for": ip, cookie } });
  const context = { params: Promise.resolve({ nextauth: path.split("/") }) };
  return (method === "GET" ? GET : POST)(request as never, context);
}

async function useUpBudget(rule: RateLimitRule, ip: string): Promise<void> {
  await db.rateLimit.create({
    data: { key: rateLimitKey(rule, addressSubject(ip)), count: rule.limit, expiresAt: new Date(Date.now() + rule.windowSeconds * 1000) },
  });
}

function testForm(): FormData {
  const form = new FormData();
  form.set("username", "octo");
  form.set("gate", "PASSED");
  return form;
}

beforeEach(async () => {
  await resetDb();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.stubEnv("ENABLE_TEST_LOGIN", "true");
  mocks.headers = new Headers({ "x-forwarded-for": ANA });
});

describe("/api/auth route", () => {
  it.each([
    { method: "GET", path: "callback/github", rule: RATE_LIMITS.signInCallback, cookie: PKCE },
    { method: "POST", path: "signin/github", rule: RATE_LIMITS.signInStart, cookie: CSRF },
  ] as const)("$method $path: refuses the call after the limit with 429; another address is fine", async ({ method, path, rule, cookie }) => {
    for (let i = 0; i < rule.limit; i++) expect((await call(method, path, ANA, cookie)).status).toBe(200);
    mocks.handler.mockClear();

    const refused = await call(method, path, ANA, cookie);

    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await refused.text()).toMatch(/Please try again in \d+ minutes?\./);
    expect(mocks.handler).not.toHaveBeenCalled();
    expect((await call(method, path, BEN, cookie)).status).toBe(200);
  });

  it.each([
    { method: "GET", path: "callback/github", rule: RATE_LIMITS.signInCallback, counted: [PKCE, `a=1; __Secure-${PKCE}`], other: CSRF },
    { method: "POST", path: "signin/github", rule: RATE_LIMITS.signInStart, counted: [CSRF, `a=1; __Host-${CSRF}`], other: PKCE },
  ] as const)("$method $path: only requests with the cookie Auth.js needs count, so other websites cannot use up the budget", async (test) => {
    const { method, path, rule, counted, other } = test;
    for (const cookie of ["", other, `x${counted[0]}`]) expect((await call(method, path, ANA, cookie)).status).toBe(200);
    expect(await db.rateLimit.count()).toBe(0);

    await useUpBudget(rule, ANA);
    for (const cookie of counted) expect((await call(method, path, ANA, cookie)).status).toBe(429);
    // Passed on: Auth.js itself refuses it.
    expect((await call(method, path, ANA)).status).toBe(200);
  });

  it("does not count reading the session, the CSRF token or signing out", async () => {
    await call("GET", "session", ANA);
    await call("GET", "csrf", ANA);
    await call("GET", "signin", ANA);
    await call("POST", "signout", ANA);
    expect(await db.rateLimit.count()).toBe(0);
    expect(mocks.handler).toHaveBeenCalledTimes(4);
  });

  it("the test sign-in has its own generous budget, which production never uses", async () => {
    await useUpBudget(RATE_LIMITS.testSignIn, ANA);
    expect((await call("POST", "callback/test-login", ANA, CSRF)).status).toBe(429);

    vi.stubEnv("NODE_ENV", "production");
    await useUpBudget(RATE_LIMITS.signInCallback, BEN);
    expect((await call("POST", "callback/test-login", BEN, PKCE)).status).toBe(429);
  });
});

describe("sign-in actions", () => {
  it("GitHub button: shares the budget of the route and returns a message instead of redirecting", async () => {
    await useUpBudget(RATE_LIMITS.signInStart, ANA);

    const state = await signInWithGithub({}, new FormData());

    expect(state.code).toBe("RATE_LIMITED");
    expect(state.message).toMatch(/Please try again in 10 minutes\./);
    expect(mocks.signIn).not.toHaveBeenCalled();

    mocks.headers = new Headers({ "x-forwarded-for": BEN });
    await signInWithGithub({}, new FormData());
    expect(mocks.signIn).toHaveBeenCalledOnce();
  });

  it("test sign-in: refused after its limit", async () => {
    await testSignIn({}, testForm());
    expect(mocks.signIn).toHaveBeenCalledOnce();
    await db.rateLimit.updateMany({ data: { count: RATE_LIMITS.testSignIn.limit } });

    expect((await testSignIn({}, testForm())).message).toMatch(/Please try again in/);
    expect(mocks.signIn).toHaveBeenCalledOnce();
  });
});
