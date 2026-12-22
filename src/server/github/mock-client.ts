import "server-only";
import { addUtcDays } from "@/lib/dates";
import { db } from "@/server/db";
import type { GithubClient, GithubStatsResult } from "@/server/deps";

/** Usernames starting with this prefix get a simulated GitHub outage in mock mode. */
export const MOCK_ERROR_USERNAME_PREFIX = "gh-error";

const PASSING_ACCOUNT_AGE_DAYS = 3 * 365;
const PASSING_MERGED_PRS = 42;
const PASSING_CONTRIBUTIONS = 900;

/**
 * Deterministic GitHub client for local development and Playwright
 * (GITHUB_API_MODE=mock; never used in production, see githubApiMode()).
 *
 * - Username starts with "gh-error" → `{ ok: false }` (retry state).
 * - Stored gate numbers present → returns them, so a test user created as
 *   "passes"/"fails" keeps that outcome on re-check.
 * - Otherwise → comfortably passing numbers.
 */
export function createMockGithubClient(options: { now: () => Date }): GithubClient {
  return {
    async fetchStats(userId: string): Promise<GithubStatsResult> {
      const user = await db.user.findUnique({
        where: { id: userId },
        select: { username: true, githubCreatedAt: true, gateMergedPrs: true, gateContributions: true },
      });
      if (!user) return { ok: false, reason: "Unknown user (mock GitHub)." };
      const login = user.username ?? "mock-user";
      if (login.startsWith(MOCK_ERROR_USERNAME_PREFIX)) {
        return { ok: false, reason: "Simulated GitHub outage (mock mode)." };
      }
      if (user.githubCreatedAt && user.gateMergedPrs !== null && user.gateContributions !== null) {
        return {
          ok: true,
          stats: {
            login,
            createdAt: user.githubCreatedAt,
            mergedPrs: user.gateMergedPrs,
            contributions: user.gateContributions,
          },
        };
      }
      return {
        ok: true,
        stats: {
          login,
          createdAt: addUtcDays(options.now(), -PASSING_ACCOUNT_AGE_DAYS),
          mergedPrs: PASSING_MERGED_PRS,
          contributions: PASSING_CONTRIBUTIONS,
        },
      };
    },
  };
}
