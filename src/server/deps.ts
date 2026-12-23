import { githubApiMode } from "@/config/env";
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
};

/**
 * Real clock + the GitHub client chosen by GITHUB_API_MODE: the live GraphQL
 * client, or the deterministic mock (never in production, see githubApiMode()).
 */
export function getDeps(): Deps {
  const now = () => new Date();
  const github =
    // The literal comparison removes the mock client from a normal build (D-032).
    process.env.APP_BUILD_KIND !== "production" && githubApiMode() === "mock"
      ? createMockGithubClient({ now })
      : createLiveGithubClient({ loadToken: loadGithubToken });
  return { now, github };
}
