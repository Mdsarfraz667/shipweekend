import { githubApiMode } from "@/config/env";
import { runAfterResponse } from "@/server/after-response";
import { createEmailSender, type EmailSender } from "@/server/email/sender";
import { createLiveGithubClient } from "@/server/github/live-client";
import { createMockGithubClient } from "@/server/github/mock-client";
import { loadGithubToken } from "@/server/github/token";

export type GithubStats = {
  login: string;
  createdAt: Date;
  mergedPrs: number;
  contributions: number;
};

export type GithubStatsResult =
  | { ok: true; stats: GithubStats }
  | { ok: false; reason: string };

export type GithubClient = {
  fetchStats(userId: string): Promise<GithubStatsResult>;
};

/** Injected into services so tests can pin time and fake GitHub (docs/PLAN.md §1). */
export type Deps = {
  now: () => Date;
  github: GithubClient;
  /** Null when no provider is configured: emails are then skipped (D-033). */
  email: EmailSender | null;
  /** Runs work the user must not wait for. In the app: after the response. In tests: at once, awaited. */
  defer: (task: () => Promise<void>) => void | Promise<void>;
};

/**
 * Real clock + the GitHub client chosen by GITHUB_API_MODE: the live GraphQL
 * client, or the deterministic mock (never in production, see githubApiMode()).
 * The email sender is chosen by EMAIL_PROVIDER (see createEmailSender()).
 */
export function getDeps(): Deps {
  const now = () => new Date();
  const github =
    // The literal comparison removes the mock client from a normal build (D-032).
    process.env.APP_BUILD_KIND !== "production" && githubApiMode() === "mock"
      ? createMockGithubClient({ now })
      : createLiveGithubClient({ loadToken: loadGithubToken });
  return { now, github, email: createEmailSender(), defer: runAfterResponse };
}
