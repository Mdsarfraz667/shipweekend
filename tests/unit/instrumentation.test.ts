import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequestError, register } from "@/instrumentation";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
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

describe("register", () => {
  const LOCAL = { DATABASE_URL: "postgresql://bob:hunter2@localhost/app_test", AUTH_URL: "http://localhost:3001" };
  const REAL = { DATABASE_URL: "postgresql://bob:hunter2@localhost/app", AUTH_URL: "http://localhost:3001" };

  const SETTINGS = { AUTH_SECRET: "k".repeat(44), AUTH_GITHUB_ID: "id", AUTH_GITHUB_SECRET: "client-value" };
  const NO_SETTINGS = { DATABASE_URL: "", AUTH_URL: "", AUTH_SECRET: "", AUTH_GITHUB_ID: "", AUTH_GITHUB_SECRET: "", GITHUB_WEBHOOK_SECRET: "" };

  /** The module as compiled into a build of this kind. */
  async function registerOf(kind: string, env: Record<string, string>): Promise<() => void> {
    vi.resetModules();
    for (const [key, value] of Object.entries({ ...env, APP_BUILD_KIND: kind, E2E_BUILD: "" })) vi.stubEnv(key, value);
    return (await import("@/instrumentation")).register;
  }

  it("refuses to start e2e files on a real database, even when E2E_BUILD is not set", async () => {
    expect(await registerOf("e2e", REAL)).toThrow(/Refusing an e2e build/);
    expect(await registerOf("e2e", LOCAL)).not.toThrow();
  });

  it("starts a normal build whatever the database is called, without a word", async () => {
    const write = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await registerOf("production", { ...REAL, ...SETTINGS, GITHUB_WEBHOOK_SECRET: "", ENABLE_TEST_LOGIN: "true" })).not.toThrow();
    expect(write).not.toHaveBeenCalled();
  });

  it("refuses to start a normal build without its settings, whatever NODE_ENV says", async () => {
    for (const NODE_ENV of ["production", "development"]) {
      expect(await registerOf("production", { ...NO_SETTINGS, NODE_ENV })).toThrow(/DATABASE_URL.*AUTH_SECRET.*AUTH_URL.*AUTH_GITHUB_ID.*AUTH_GITHUB_SECRET/);
    }
  });

  it("asks nothing new of development and e2e builds", async () => {
    expect(await registerOf("development", NO_SETTINGS)).not.toThrow();
    expect(await registerOf("e2e", { ...NO_SETTINGS, ...LOCAL })).not.toThrow();
  });

  it("starts a normal build with a short webhook secret, and warns once that webhooks are off", async () => {
    const write = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await registerOf("production", { ...REAL, ...SETTINGS, GITHUB_WEBHOOK_SECRET: "too-short" })).not.toThrow();
    expect(write).toHaveBeenCalledTimes(1);
    expect(String(write.mock.calls[0][0])).toContain("GITHUB_WEBHOOK_SECRET");
    expect(String(write.mock.calls[0][0])).not.toContain("too-short");
  });

  it("starts development on a real database, and says once why the test sign-in is off", async () => {
    const write = vi.spyOn(console, "warn").mockImplementation(() => {});
    const register = await registerOf("development", { ...REAL, ENABLE_TEST_LOGIN: "true" });
    expect(register).not.toThrow();
    expect(write).toHaveBeenCalledTimes(1);
    expect(String(write.mock.calls[0][0])).toContain("test sign-in");
    expect(String(write.mock.calls[0][0])).not.toMatch(/bob|hunter2/);
  });

  it("fails at start-up when TRUSTED_PROXY_HOPS is invalid", () => {
    expect(() => register()).not.toThrow();
    vi.stubEnv("TRUSTED_PROXY_HOPS", "two");
    expect(() => register()).toThrow(/TRUSTED_PROXY_HOPS/);
  });
});
