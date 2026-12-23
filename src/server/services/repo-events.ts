import "server-only";
import { z } from "zod";
import { WEBHOOK_LIMITS } from "@/config/webhooks";
import { GITHUB_LOGIN_PATTERN, normaliseRepoUrl, safeGithubUrl, type RepoEventData } from "@/lib/github-webhook";
import { db } from "@/server/db";
import type { Deps } from "@/server/deps";
import { fromZodError, ok, type Result } from "@/server/result";
import { translateOrThrow } from "@/server/services/team-lock";

/*
 * F-16: store one verified GitHub delivery for every team whose repository it is
 * (docs/DECISIONS.md D-024). Called by the webhook route after the signature check.
 */

/** Teams in these states get repo activity. FORMING teams have not started the weekend yet. */
const RECEIVING_STATUSES = ["STARTED", "SHIPPED"] as const;

const optionalText = (max: number) => z.string().min(1).max(max).nullable();

/** Re-checked at the service boundary, so nothing reaches the database unvalidated. */
const recordRepoEventSchema = z.object({
  deliveryId: z.string().regex(new RegExp(`^[A-Za-z0-9-]{1,${WEBHOOK_LIMITS.deliveryIdMax}}$`)),
  repoUrl: z.string().max(500).nullable(),
  event: z.object({
    type: z.enum(["PING", "PUSH", "PULL_REQUEST_OPENED", "PULL_REQUEST_MERGED", "PULL_REQUEST_CLOSED"]),
    actorLogin: z.string().regex(GITHUB_LOGIN_PATTERN),
    branch: optionalText(WEBHOOK_LIMITS.branchMax),
    commitCount: z.number().int().min(0).max(WEBHOOK_LIMITS.commitCountMax).nullable(),
    commitMessage: optionalText(WEBHOOK_LIMITS.textMax),
    prNumber: z.number().int().positive().max(2_147_483_647).nullable(),
    prTitle: optionalText(WEBHOOK_LIMITS.textMax),
    url: z.string().nullable().refine((value) => value === null || safeGithubUrl(value) === value),
  }),
});

export type RecordRepoEventInput = { deliveryId: string; repoUrl: string | null; event: RepoEventData };

export type RecordRepoEventOutcome =
  /** New rows were written (one per matching team). */
  | { status: "recorded"; teams: number }
  /** Every matching team already has this delivery id: a replay. */
  | { status: "duplicate" }
  /** No STARTED or SHIPPED team has this repository. */
  | { status: "no-team" };

/** Teams whose saved repository link normalises to `repoUrl`. */
async function findReceivingTeams(repoUrl: string): Promise<string[]> {
  // Narrow in SQL by the path ("/owner/repo"), then compare the normalised URLs exactly.
  const path = new URL(repoUrl).pathname;
  const candidates = await db.team.findMany({
    where: { status: { in: [...RECEIVING_STATUSES] }, repoUrl: { contains: path, mode: "insensitive" } },
    select: { id: true, repoUrl: true },
  });
  return candidates.filter((team) => team.repoUrl !== null && normaliseRepoUrl(team.repoUrl) === repoUrl).map((team) => team.id);
}

/**
 * Inserts the event for each matching team. Replays are handled by the unique
 * (deliveryId, teamId) constraint with ON CONFLICT DO NOTHING (`skipDuplicates`), so
 * concurrent identical deliveries cannot both insert: there is no read-then-write gap.
 */
export async function recordRepoEvent(
  input: RecordRepoEventInput,
  deps: Pick<Deps, "now">,
): Promise<Result<RecordRepoEventOutcome>> {
  const parsed = recordRepoEventSchema.safeParse(input);
  if (!parsed.success) return fromZodError(parsed.error, "Invalid repository event.");
  const { deliveryId, repoUrl, event } = parsed.data;

  const normalised = repoUrl === null ? null : normaliseRepoUrl(repoUrl);
  if (normalised === null) return ok({ status: "no-team" });
  const teamIds = await findReceivingTeams(normalised);
  if (teamIds.length === 0) return ok({ status: "no-team" });

  const occurredAt = deps.now();
  try {
    const { count } = await db.repoEvent.createMany({
      data: teamIds.map((teamId) => ({ teamId, deliveryId, occurredAt, ...event })),
      skipDuplicates: true,
    });
    return ok(count === 0 ? { status: "duplicate" } : { status: "recorded", teams: count });
  } catch (error) {
    return translateOrThrow(error);
  }
}
