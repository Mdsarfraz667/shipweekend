import "server-only";
import { WEBHOOK_LIMITS } from "@/config/webhooks";
import type { RepoEventData } from "@/lib/github-webhook";
import { db } from "@/server/db";

export type RepoEventView = RepoEventData & { id: string; occurredAt: Date };

/**
 * The newest repo events of one team (F-16), newest first, at most
 * WEBHOOK_LIMITS.eventsShown. Public like the repository link: no viewer check.
 */
export async function getRepoEvents(teamId: string): Promise<RepoEventView[]> {
  return db.repoEvent.findMany({
    where: { teamId },
    orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    take: WEBHOOK_LIMITS.eventsShown,
    select: {
      id: true,
      type: true,
      actorLogin: true,
      branch: true,
      commitCount: true,
      commitMessage: true,
      prNumber: true,
      prTitle: true,
      url: true,
      occurredAt: true,
    },
  });
}
