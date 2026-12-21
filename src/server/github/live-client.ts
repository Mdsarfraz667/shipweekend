/**
 * Live GitHub client for the experience gate (docs/notes/03-gate.md).
 *
 * Two small GraphQL POSTs with the user's own OAuth token:
 *   1. viewer { login createdAt contributionsCollection { contributionCalendar { totalContributions } } }
 *   2. search(query: "is:pr is:merged author:<login>", type: ISSUE) { issueCount }
 * The second needs the login returned by the first, so they cannot be one request.
 *
 * Never throws: every failure becomes `{ ok: false, reason }`. The token is never
 * logged and is redacted from every reason string.
 */
import { z } from "zod";
import type { GithubClient, GithubStatsResult } from "@/server/deps";

export const GITHUB_GRAPHQL_URL = "https://api.github.com/graphql";
export const DEFAULT_GITHUB_TIMEOUT_MS = 10_000;
const MAX_REASON_DETAIL = 200;

/** Same login rule as the test sign-in: keeps the search query free of extra qualifiers. */
const LOGIN_PATTERN = /^[a-zA-Z0-9](?:[a-zA-Z0-9]|-(?=[a-zA-Z0-9]))*$/;

const VIEWER_QUERY = `query GateViewer {
  viewer {
    login
    createdAt
    contributionsCollection { contributionCalendar { totalContributions } }
  }
}`;

const MERGED_PRS_QUERY = `query GateMergedPrs($q: String!) {
  search(query: $q, type: ISSUE, first: 1) { issueCount }
}`;

const viewerSchema = z.object({
  data: z.object({
    viewer: z.object({
      login: z.string().min(1).max(39).regex(LOGIN_PATTERN),
      createdAt: z.iso.datetime({ offset: true }),
      contributionsCollection: z.object({
        contributionCalendar: z.object({ totalContributions: z.number().int().nonnegative() }),
      }),
    }),
  }),
});

const searchSchema = z.object({
  data: z.object({ search: z.object({ issueCount: z.number().int().nonnegative() }) }),
});

const graphqlErrorsSchema = z.object({
  errors: z.array(z.object({ message: z.string().optional(), type: z.string().optional() })).min(1),
});

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export type LiveGithubClientOptions = {
  /** Loads the user's GitHub OAuth access token, or null when there is none. */
  loadToken: (userId: string) => Promise<string | null>;
  fetch?: FetchLike;
  timeoutMs?: number;
};

type Step<T> = { ok: true; value: T } | { ok: false; reason: string };

function fail(reason: string): { ok: false; reason: string } {
  return { ok: false, reason };
}

function rateLimitReason(headers: Headers): string {
  const retryAfter = headers.get("retry-after");
  if (retryAfter && /^\d+$/.test(retryAfter)) {
    return `GitHub rate limit reached; try again in ${retryAfter} seconds.`;
  }
  return "GitHub rate limit reached; try again later.";
}

function isRateLimited(response: Response): boolean {
  if (response.status === 429) return true;
  const remaining = response.headers.get("x-ratelimit-remaining");
  return (response.status === 403 || response.status === 200) &&
    (remaining === "0" || (response.status === 403 && response.headers.has("retry-after")));
}

function httpReason(response: Response): string {
  if (isRateLimited(response)) return rateLimitReason(response.headers);
  if (response.status === 401) return "GitHub rejected the sign-in token (HTTP 401). Sign in with GitHub again.";
  if (response.status === 403) return "GitHub refused the request (HTTP 403).";
  return `GitHub returned HTTP ${response.status}.`;
}

function graphqlErrorReason(body: z.infer<typeof graphqlErrorsSchema>, response: Response): string {
  const rateLimited =
    isRateLimited(response) ||
    body.errors.some((e) => e.type === "RATE_LIMITED" || /rate limit/i.test(e.message ?? ""));
  if (rateLimited) return rateLimitReason(response.headers);
  const first = body.errors[0];
  const detail = (first?.message ?? first?.type ?? "unknown error").slice(0, MAX_REASON_DETAIL);
  return `GitHub GraphQL error: ${detail}`;
}

async function postGraphql<T>(
  doFetch: FetchLike,
  token: string,
  signal: AbortSignal,
  body: { query: string; variables?: Record<string, string> },
  schema: z.ZodType<T>,
): Promise<Step<T>> {
  let response: Response;
  try {
    response = await doFetch(GITHUB_GRAPHQL_URL, {
      method: "POST",
      headers: {
        Authorization: `bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        "User-Agent": "ShipWeekend-gate",
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (signal.aborted) return fail("GitHub did not answer in time.");
    const name = error instanceof Error ? error.name : "Error";
    return fail(`Could not reach GitHub (network error: ${name}).`);
  }

  if (!response.ok) return fail(httpReason(response));

  let json: unknown;
  try {
    json = await response.json();
  } catch {
    if (signal.aborted) return fail("GitHub did not answer in time.");
    return fail("GitHub returned a response that is not valid JSON.");
  }

  const errors = graphqlErrorsSchema.safeParse(json);
  if (errors.success) return fail(graphqlErrorReason(errors.data, response));
  if (isRateLimited(response)) return fail(rateLimitReason(response.headers));

  const parsed = schema.safeParse(json);
  if (!parsed.success) return fail("GitHub returned a response in an unexpected shape.");
  return { ok: true, value: parsed.data };
}

function redact(reason: string, token: string): string {
  return token.length > 0 ? reason.split(token).join("[redacted]") : reason;
}

export function createLiveGithubClient(options: LiveGithubClientOptions): GithubClient {
  const doFetch: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  const timeoutMs = options.timeoutMs ?? DEFAULT_GITHUB_TIMEOUT_MS;

  async function fetchWithToken(token: string): Promise<GithubStatsResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const viewer = await postGraphql(doFetch, token, controller.signal, { query: VIEWER_QUERY }, viewerSchema);
      if (!viewer.ok) return viewer;
      const { login, createdAt, contributionsCollection } = viewer.value.data.viewer;

      const search = await postGraphql(
        doFetch,
        token,
        controller.signal,
        { query: MERGED_PRS_QUERY, variables: { q: `is:pr is:merged author:${login}` } },
        searchSchema,
      );
      if (!search.ok) return search;

      return {
        ok: true,
        stats: {
          login,
          createdAt: new Date(createdAt),
          mergedPrs: search.value.data.search.issueCount,
          contributions: contributionsCollection.contributionCalendar.totalContributions,
        },
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async fetchStats(userId: string): Promise<GithubStatsResult> {
      let token: string | null;
      try {
        token = await options.loadToken(userId);
      } catch {
        return fail("Could not load the GitHub token.");
      }
      if (!token) return fail("No GitHub token on file. Sign in with GitHub again.");

      try {
        const result = await fetchWithToken(token);
        return result.ok ? result : fail(redact(result.reason, token));
      } catch {
        return fail("Unexpected error while talking to GitHub.");
      }
    },
  };
}
