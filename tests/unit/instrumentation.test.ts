import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequestError, register } from "@/instrumentation";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("register", () => {
  it("fails at start-up when TRUSTED_PROXY_HOPS is invalid", () => {
    expect(() => register()).not.toThrow();
    vi.stubEnv("TRUSTED_PROXY_HOPS", "two");
    expect(() => register()).toThrow(/TRUSTED_PROXY_HOPS/);
  });
});

describe("onRequestError", () => {
  it("logs an uncaught server error without the query string or headers", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const write = vi.spyOn(console, "error").mockImplementation(() => {});
    await onRequestError(
      Object.assign(new Error("boom"), { digest: "123" }),
      { path: "/api/auth/callback/github?code=oauth-code&state=s", method: "GET", headers: { cookie: "crumb" } },
      { routerKind: "App Router", routePath: "/api/auth/[...nextauth]", routeType: "route", renderSource: undefined, revalidateReason: undefined } as never,
    );
    const line = String(write.mock.calls[0][0]);
    expect(line).not.toMatch(/oauth-code|crumb/);
    expect(JSON.parse(line)).toMatchObject({
      level: "error",
      scope: "server",
      message: "uncaught request error",
      fields: { path: "/api/auth/callback/github", method: "GET", routeType: "route", digest: "123", error: { message: "boom" } },
    });
  });
});
