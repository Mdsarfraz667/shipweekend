import "server-only";

export type DriverCause = { originalCode?: unknown; constraint?: { index?: unknown; fields?: unknown } };

/** What the pg driver adapter attaches to Prisma errors (meta.driverAdapterError.cause). */
export function driverCause(error: unknown): DriverCause | undefined {
  const { meta } = (error ?? {}) as { meta?: { driverAdapterError?: { cause?: DriverCause } } };
  return meta?.driverAdapterError?.cause;
}

/** PostgreSQL's own error code, for example 55P03 for a lock timeout. */
export function sqlState(error: unknown): string | undefined {
  const code = driverCause(error)?.originalCode;
  return typeof code === "string" ? code : undefined;
}

/** Log fields for a failed query. Never the message: it can quote a row value or a key. */
export function describeDbError(error: unknown): { error: string; code?: string; sqlState?: string } {
  const code = typeof error === "object" && error && "code" in error ? String(error.code) : undefined;
  return { error: error instanceof Error ? error.name : "unknown", code, sqlState: sqlState(error) };
}
