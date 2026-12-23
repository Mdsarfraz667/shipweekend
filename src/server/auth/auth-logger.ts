import { createLogger } from "@/lib/logger";

const log = createLogger("auth");

/** Auth.js error types that end a sign-in without being marked `kind: "signIn"`. */
const SIGN_IN_TYPES: readonly string[] = ["AccessDenied", "CallbackRouteError", "InvalidCheck"];

function property(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined;
}

/**
 * Auth.js `logger` option. Its default logger prints the whole `cause`, which can hold the
 * provider's response; this one keeps the type, provider and underlying error only.
 */
export const authLogger = {
  error(error: Error): void {
    const type = property(error, "type");
    const failedSignIn = property(error, "kind") === "signIn" || SIGN_IN_TYPES.includes(String(type));
    const underlying = property(error.cause, "err");
    log.error(failedSignIn ? "sign-in failed" : "auth error", {
      type,
      provider: property(error.cause, "provider"),
      error,
      ...(underlying instanceof Error ? { underlying } : {}),
    });
  },
  warn(code: string): void {
    log.warn("auth warning", { code });
  },
};
