import "server-only";
import { JOIN_TX } from "@/config/join";
import { Prisma } from "@/generated/prisma/client";
import { createLogger } from "@/lib/logger";
import { err, type AppError, type Result } from "@/server/result";

/*
 * The Team row lock and the translation of expected database failures, shared by every
 * service that writes to a team or its idea: join requests, startTeam, updateTeamSettings,
 * updateIdea, closeIdea, rescheduleIdea, submitDemo (D-013, D-028). Inserts that only point
 * to a team (tasks, updates, confirmations, webhook events) use the translation alone. Lock order: Team row
 * first, then Idea, then child rows.
 */

// ---------------------------------------------------------------------------
// Database error translation
// ---------------------------------------------------------------------------

/** Postgres SQLSTATE codes we expect under contention or when a constraint backstop fires. */
const PG = {
  uniqueViolation: "23505",
  foreignKeyViolation: "23503",
  checkViolation: "23514",
  serializationFailure: "40001",
  deadlockDetected: "40P01",
  lockNotAvailable: "55P03",
  /** statement_timeout ran out (src/config/database.ts); the statement was rolled back. */
  queryCanceled: "57014",
} as const;

/** Prisma error codes that carry the same meaning when no SQLSTATE is attached. */
const PRISMA = {
  uniqueViolation: "P2002",
  foreignKeyViolation: "P2003",
  writeConflict: "P2034",
  transactionApiError: "P2028",
} as const;

export const MESSAGES = {
  duplicate: "You have already requested to join this idea.",
  slotFilled: "That role was just filled.",
  teamFull: "This team is already full.",
  busy: "Someone else is updating this team right now. Please try again.",
  gone: "That idea or role no longer exists.",
} as const;

const log = createLogger("db");

type DriverCause = { originalCode?: unknown; constraint?: { index?: unknown; fields?: unknown } };

/** What the pg driver adapter attaches to Prisma errors (meta.driverAdapterError.cause). */
function driverCause(error: Prisma.PrismaClientKnownRequestError): DriverCause | undefined {
  return (error.meta as { driverAdapterError?: { cause?: DriverCause } } | undefined)?.driverAdapterError?.cause;
}

function sqlState(error: Prisma.PrismaClientKnownRequestError): string | undefined {
  const code = driverCause(error)?.originalCode;
  return typeof code === "string" ? code : undefined;
}

/**
 * The user sees "try again" or "just filled"; the operator needs to see that the database
 * said no, above all when the pool is exhausted. Codes and the constraint (or its columns)
 * only: the message can quote row values.
 */
function logTranslated(error: Prisma.PrismaClientKnownRequestError, result: Result<never>): void {
  const constraint = driverCause(error)?.constraint;
  log.warn("database error answered with a typed result", {
    prismaCode: error.code,
    sqlState: sqlState(error),
    constraint: constraint?.index ?? constraint?.fields,
    answer: result.ok ? undefined : result.error.code,
  });
}

/**
 * Turns an expected database failure into a typed Result and logs it (not a JoinAbort,
 * which is a business answer). Returns null for anything
 * unexpected, which the caller re-throws (a real bug must not be hidden as a conflict).
 */
export function translateJoinDbError(error: unknown): Result<never> | null {
  if (error instanceof JoinAbort) return { ok: false, error: error.appError };
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return null;
  const translated = translateKnownError(error);
  if (translated) logTranslated(error, translated);
  return translated;
}

function translateKnownError(error: Prisma.PrismaClientKnownRequestError): Result<never> | null {
  const state = sqlState(error);
  if (state === PG.uniqueViolation || error.code === PRISMA.uniqueViolation) {
    const target = JSON.stringify(error.meta ?? {});
    if (target.includes("TeamMember_roleSlotId_key")) return err("CONFLICT", MESSAGES.slotFilled);
    if (target.includes("JoinRequest_ideaId_userId_key")) return err("CONFLICT", MESSAGES.duplicate);
    return err("CONFLICT", "That change conflicts with another one. Please reload and try again.");
  }
  if (state === PG.checkViolation) return err("RULE_VIOLATION", MESSAGES.teamFull);
  if (state === PG.foreignKeyViolation || error.code === PRISMA.foreignKeyViolation) {
    return err("NOT_FOUND", MESSAGES.gone);
  }
  if (
    state === PG.lockNotAvailable ||
    state === PG.queryCanceled ||
    state === PG.deadlockDetected ||
    state === PG.serializationFailure ||
    error.code === PRISMA.writeConflict ||
    error.code === PRISMA.transactionApiError
  ) {
    return err("CONFLICT", MESSAGES.busy);
  }
  return null;
}

/** Thrown inside a transaction to roll it back and return `appError` to the caller. */
export class JoinAbort extends Error {
  constructor(readonly appError: AppError) {
    super(appError.message);
    this.name = "JoinAbort";
  }
}

export function translateOrThrow(error: unknown): Result<never> {
  const translated = translateJoinDbError(error);
  if (translated) return translated;
  throw error;
}

// ---------------------------------------------------------------------------
// Team row lock
// ---------------------------------------------------------------------------

/** Transaction settings for every transaction that locks a Team row. */
export const TEAM_LOCK_TX_OPTIONS = {
  maxWait: JOIN_TX.maxWaitMs,
  timeout: JOIN_TX.timeoutMs,
  isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
} as const;

export type LockedTeam = { id: string; status: string; memberCount: number };

/**
 * Step 1 of PLAN §6: lock the team row. Every accept/decline for this team queues here,
 * so the reads that follow cannot be invalidated by another decision before we commit.
 * `lock_timeout` makes a stuck wait fail fast (55P03) instead of hanging.
 */
export async function lockTeam(tx: Prisma.TransactionClient, teamId: string): Promise<LockedTeam | null> {
  await tx.$queryRaw`SELECT set_config('lock_timeout', ${`${JOIN_TX.lockTimeoutMs}ms`}, true)`;
  const rows = await tx.$queryRaw<LockedTeam[]>`
    SELECT "id", "status"::text AS "status", "memberCount"
      FROM "Team"
     WHERE "id" = ${teamId}
       FOR UPDATE`;
  return rows[0] ?? null;
}
