/** GitHub webhook limits (docs/FEATURES.md F-16, docs/DECISIONS.md D-024 and D-034). */
export const WEBHOOK_LIMITS = {
  /** Largest accepted request body: 1 MB. Bigger deliveries get 413 before any parsing. */
  maxBodyBytes: 1024 * 1024,
  /** Commit message first line and pull request title are cut to this many characters. */
  textMax: 200,
  /** Longest branch name kept (git allows more; longer ones are cut). */
  branchMax: 255,
  /** Stored commit counts are capped here (GitHub itself lists at most 2048 commits). */
  commitCountMax: 1000,
  /** GitHub delivery ids are GUIDs; anything longer than this is refused. */
  deliveryIdMax: 64,
  /** How many repo events the team page shows (newest first). */
  eventsShown: 20,
} as const;

/** Path of one team's webhook route (D-034); the payload URL is the app origin + this. */
export function githubWebhookPath(teamId: string): string {
  return `/api/webhooks/github/${encodeURIComponent(teamId)}`;
}

/** Events the route accepts; every other X-GitHub-Event gets 204 and nothing is stored. */
export const GITHUB_WEBHOOK_EVENTS = ["ping", "push", "pull_request"] as const;
