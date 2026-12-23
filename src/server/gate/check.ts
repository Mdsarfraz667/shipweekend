import "server-only";
import { GATE_THRESHOLDS } from "@/config/gate";
import { createLogger } from "@/lib/logger";
import { db } from "@/server/db";
import type { Deps, GithubStatsResult } from "@/server/deps";
import { err, ok, type Result } from "@/server/result";
import { evaluateGate, type GateCheck } from "./evaluate";

const log = createLogger("gate");
const HOUR_MS = 60 * 60 * 1000;

export type GateStatus = "UNCHECKED" | "PASSED" | "FAILED" | "ERROR";

/** What the UI needs to render the gate panel. */
export type GateView = {
  status: GateStatus;
  /** Per-check numbers vs thresholds; null when no numbers have ever been stored. */
  checks: GateCheck[] | null;
  checkedAt: Date | null;
  /** Why the last check could not finish (status ERROR only). */
  error: string | null;
  /** True when the stored result was reused instead of asking GitHub. */
  fromCache: boolean;
};

export const GATE_COLUMNS = {
  gateStatus: true,
  githubCreatedAt: true,
  gateMergedPrs: true,
  gateContributions: true,
  gateCheckedAt: true,
  gateError: true,
} as const;

export type StoredGate = {
  gateStatus: GateStatus;
  githubCreatedAt: Date | null;
  gateMergedPrs: number | null;
  gateContributions: number | null;
  gateCheckedAt: Date | null;
  gateError: string | null;
};

/** A stored PASSED/FAILED younger than the cache window (cacheHours). ERROR is never fresh. */
export function isFreshResult(stored: Pick<StoredGate, "gateStatus" | "gateCheckedAt">, now: Date): boolean {
  if (stored.gateStatus !== "PASSED" && stored.gateStatus !== "FAILED") return false;
  if (!stored.gateCheckedAt) return false;
  return now.getTime() - stored.gateCheckedAt.getTime() < GATE_THRESHOLDS.cacheHours * HOUR_MS;
}

/** Builds the view from stored columns (no I/O). */
export function gateViewFromStored(stored: StoredGate, now: Date, fromCache = true): GateView {
  const { githubCreatedAt, gateMergedPrs, gateContributions } = stored;
  const checks =
    githubCreatedAt !== null && gateMergedPrs !== null && gateContributions !== null
      ? evaluateGate(
          { createdAt: githubCreatedAt, mergedPrs: gateMergedPrs, contributions: gateContributions },
          now,
          GATE_THRESHOLDS,
        ).checks
      : null;
  return {
    status: stored.gateStatus,
    checks,
    checkedAt: stored.gateCheckedAt,
    error: stored.gateStatus === "ERROR" ? stored.gateError : null,
    fromCache,
  };
}

/** Reads the stored gate state for the panel. Never calls GitHub. Null for an unknown user. */
export async function getGateView(userId: string, now: Date): Promise<GateView | null> {
  const stored = await db.user.findUnique({ where: { id: userId }, select: GATE_COLUMNS });
  return stored ? gateViewFromStored(stored, now) : null;
}

async function safeFetchStats(userId: string, deps: Deps): Promise<GithubStatsResult> {
  try {
    return await deps.github.fetchStats(userId);
  } catch {
    return { ok: false, reason: "Unexpected error while checking GitHub." };
  }
}

/**
 * Returns the gate result for `userId`. Reuses a fresh stored PASSED/FAILED
 * unless `force`; otherwise asks GitHub once, evaluates and stores the numbers,
 * status and time. A GitHub failure stores status ERROR + gateError and keeps the
 * previously stored numbers: it never passes and never fails the user.
 */
export async function checkGate(
  userId: string,
  deps: Deps,
  options: { force?: boolean } = {},
): Promise<Result<GateView>> {
  const stored = await db.user.findUnique({ where: { id: userId }, select: GATE_COLUMNS });
  if (!stored) return err("UNAUTHENTICATED", "Please sign in again.");

  const now = deps.now();
  if (!options.force && isFreshResult(stored, now)) return ok(gateViewFromStored(stored, now));

  const fetched = await safeFetchStats(userId, deps);

  if (!fetched.ok) {
    const updated = await db.user.update({
      where: { id: userId },
      data: { gateStatus: "ERROR", gateError: fetched.reason, gateCheckedAt: now },
      select: GATE_COLUMNS,
    });
    log.warn("GitHub check failed", { userId, reason: fetched.reason });
    return ok(gateViewFromStored(updated, now, false));
  }

  const { stats } = fetched;
  const evaluation = evaluateGate(stats, now, GATE_THRESHOLDS);
  const updated = await db.user.update({
    where: { id: userId },
    data: {
      gateStatus: evaluation.status,
      githubCreatedAt: stats.createdAt,
      gateMergedPrs: stats.mergedPrs,
      gateContributions: stats.contributions,
      gateCheckedAt: now,
      gateError: null,
    },
    select: GATE_COLUMNS,
  });
  return ok({ ...gateViewFromStored(updated, now, false), checks: evaluation.checks });
}
