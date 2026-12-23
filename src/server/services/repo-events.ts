import "server-only";
import { z } from "zod";
import { WEBHOOK_LIMITS } from "@/config/webhooks";
import { GITHUB_LOGIN_PATTERN, normaliseRepoUrl, safeGithubUrl, type RepoEventData } from "@/lib/github-webhook";
import { recordIdSchema } from "@/lib/record-id";
import { db } from "@/server/db";
import type { Deps } from "@/server/deps";
import { fromZodError, ok, type Result } from "@/server/result";
import { translateOrThrow } from "@/server/services/team-lock";

/*
 * F-16: store one verified GitHub delivery for the team whose webhook sent it
 * (docs/DECISIONS.md D-024, D-034). Called by the webhook route after the signature check.
 */

/** Teams in these states get repo activity. FORMING teams have not started the weekend yet. */
const RECEIVING_STATUSES = ["STARTED", "SHIPPED"] as const;

const optionalText = (max: number) => z.string().min(1).max(max).nullable();

/** Re-checked at the service boundary, so nothing reaches the database unvalidated. */
const recordRepoEventSchema = z.object({
  teamId: recordIdSchema,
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

export type RecordRepoEventInput = { teamId: string; deliveryId: string; repoUrl: string | null; event: RepoEventData };

export type RecordRepoEventOutcome = {
  /**
   * recorded: a new row. duplicate: the team already has this delivery id (a replay).
   * no-match: no such team, not STARTED or SHIPPED, or another repository than its saved link.
   */
  status: "recorded" | "duplicate" | "no-match";
};

/** True when the team exists, has started, and its saved link normalises to `repoUrl`. */
async function receivesFrom(teamId: string, repoUrl: string): Promise<boolean> {
  const team = await db.team.findFirst({
    where: { id: teamId, status: { in: [...RECEIVING_STATUSES] } },
    select: { repoUrl: true },
  });
  return Boolean(team?.repoUrl) && normaliseRepoUrl(team?.repoUrl ?? "") === repoUrl;
}

/**
 * Inserts the event for the team whose secret signed it, and for no other. Replays are handled by
 * the unique (deliveryId, teamId) constraint with ON CONFLICT DO NOTHING (`skipDuplicates`), so
 * concurrent identical deliveries cannot both insert: there is no read-then-write gap.
 */
export async function recordRepoEvent(
  input: RecordRepoEventInput,
  deps: Pick<Deps, "now">,
): Promise<Result<RecordRepoEventOutcome>> {
  const parsed = recordRepoEventSchema.safeParse(input);
  if (!parsed.success) return fromZodError(parsed.error, "Invalid repository event.");
  const { teamId, deliveryId, repoUrl, event } = parsed.data;

  const normalised = repoUrl === null ? null : normaliseRepoUrl(repoUrl);
  if (normalised === null || !(await receivesFrom(teamId, normalised))) return ok({ status: "no-match" });

  try {
    const { count } = await db.repoEvent.createMany({
      data: [{ teamId, deliveryId, occurredAt: deps.now(), ...event }],
      skipDuplicates: true,
    });
    return ok({ status: count === 0 ? "duplicate" : "recorded" });
  } catch (error) {
    return translateOrThrow(error);
  }
}
