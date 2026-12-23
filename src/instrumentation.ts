import type { Instrumentation } from "next";
import { createLogger } from "@/lib/logger";

const log = createLogger("server");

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
