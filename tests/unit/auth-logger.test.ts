import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authLogger } from "@/server/auth/auth-logger";

/** Same shape as the classes in @auth/core/errors (not a direct dependency). */
function authError(type: string, kind = "error", cause?: unknown): Error {
  return Object.assign(new Error(`${type} happened`, { cause }), { type, kind });
}

function lines(level: "warn" | "error") {
  const spy = vi.spyOn(console, level).mockImplementation(() => {});
  return () => spy.mock.calls.map(([line]) => String(line));
}

beforeEach(() => vi.stubEnv("NODE_ENV", "production"));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("authLogger", () => {
  it("logs a failed sign-in with its type and underlying error, not Auth.js's extra details", () => {
    const written = lines("error");
    const cause = { err: new Error("GitHub said no"), provider: "github", token: "opaque-one", profile: { bio: "opaque-two" } };
    authLogger.error(authError("CallbackRouteError", "error", cause));
    const [line] = written();
    expect(line).not.toContain("opaque");
    expect(JSON.parse(line)).toMatchObject({
      scope: "auth",
      message: "sign-in failed",
      fields: { type: "CallbackRouteError", provider: "github", underlying: { message: "GitHub said no" } },
    });
  });

  it("treats a refused OAuth callback as a failed sign-in and other errors as auth errors", () => {
    const written = lines("error");
    authLogger.error(authError("OAuthCallbackError", "signIn"));
    authLogger.error(authError("JWTSessionError"));
    authLogger.error(new Error("plain"));
    expect(written().map((line) => JSON.parse(line).message)).toEqual(["sign-in failed", "auth error", "auth error"]);
  });

  it("logs warnings by code", () => {
    const written = lines("warn");
    authLogger.warn("env-url-basepath-mismatch");
    expect(JSON.parse(written()[0])).toMatchObject({ scope: "auth", fields: { code: "env-url-basepath-mismatch" } });
  });
});
