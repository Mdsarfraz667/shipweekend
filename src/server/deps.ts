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

/** Placeholder until the gate feature (3) supplies the real GraphQL client. */
const placeholderGithub: GithubClient = {
  fetchStats: async () => ({ ok: false, reason: "not implemented" }),
};

export function getDeps(): Deps {
  return { now: () => new Date(), github: placeholderGithub };
}
