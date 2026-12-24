import type { Instrumentation } from "next";
import { assertE2eEnv, BUILD_KIND } from "@/config/e2e-build";
import { GITHUB_WEBHOOK_SECRET_MIN_LENGTH, githubWebhookSecret, testLoginRefusal, trustedProxyHops } from "@/config/env";
import { assertProductionEnv } from "@/config/production-env";
import { createLogger } from "@/lib/logger";

const log = createLogger("server");

/**
 * Next.js runs this once, before the first request. After a throw it prints the error and
 * answers 500 to everything, health checks included, so a bad deploy is never put to use.
 * The kind of build is the compiled one, so e2e files that were copied somewhere else are
 * refused too (D-032). A normal build also needs its sign-in and database settings (D-035);
 * development and e2e builds do not.
 */
export function register(): void {
  if (BUILD_KIND === "e2e") assertE2eEnv(process.env);
  if (BUILD_KIND === "production") checkProductionSettings();
  trustedProxyHops();
  const reason = testLoginRefusal();
  if (reason) log.warn("the test sign-in and mock GitHub are off", { reason });
}

function checkProductionSettings(): void {
  assertProductionEnv(process.env);
  if (process.env.GITHUB_WEBHOOK_SECRET && !githubWebhookSecret()) {
    log.warn("webhooks are off", { reason: `GITHUB_WEBHOOK_SECRET is shorter than ${GITHUB_WEBHOOK_SECRET_MIN_LENGTH} characters` });
  }
}

/**
 * Next.js calls this for every uncaught error in a page, route handler, server action or
 * the proxy (not for redirect() or notFound()). The query string is cut (it can hold an
 * OAuth code) and headers are never read.
 */
export const onRequestError: Instrumentation.onRequestError = (error, request, context) => {
  const digest = typeof error === "object" && error !== null && "digest" in error ? String(error.digest) : undefined;
  log.error("uncaught request error", {
    method: request.method,
    path: request.path.split("?")[0],
    routePath: context.routePath,
    routeType: context.routeType,
    digest,
    error,
  });
};
