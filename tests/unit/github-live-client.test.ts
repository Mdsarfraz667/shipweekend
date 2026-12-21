import { describe, expect, it } from "vitest";
import { createLiveGithubClient, GITHUB_GRAPHQL_URL, type FetchLike } from "@/server/github/live-client";

const FAKE_TOKEN = "gho_FAKE_TEST_TOKEN_not_real_0000";

type Call = { url: string; init: RequestInit };

function json(body: unknown, init: ResponseInit = {}): Response {
  const headers = { "content-type": "application/json", ...((init.headers as Record<string, string>) ?? {}) };
  return new Response(JSON.stringify(body), { status: init.status ?? 200, headers });
}

const VIEWER_BODY = {
  data: {
    viewer: {
      login: "octo-dev",
      createdAt: "2020-03-04T05:06:07Z",
      contributionsCollection: { contributionCalendar: { totalContributions: 321 } },
    },
  },
};
const SEARCH_BODY = { data: { search: { issueCount: 27 } } };

/** Fake fetch that returns the given responses in order and records each call. */
function fakeFetch(...responses: Array<Response | (() => Promise<Response>)>): FetchLike & { calls: Call[] } {
  const calls: Call[] = [];
  const queue = [...responses];
  const fn = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = queue.shift();
    if (!next) throw new Error("unexpected extra request");
    return typeof next === "function" ? next() : next;
  };
  return Object.assign(fn, { calls });
}

function client(fetch: FetchLike, token: string | null = FAKE_TOKEN, timeoutMs?: number) {
  return createLiveGithubClient({ fetch, loadToken: async () => token, timeoutMs });
}

async function expectFailure(result: Awaited<ReturnType<ReturnType<typeof client>["fetchStats"]>>, pattern: RegExp) {
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.reason).toMatch(pattern);
  expect(result.reason).not.toContain(FAKE_TOKEN);
}

describe("live GitHub client", () => {
  it("maps a successful viewer + search response to stats", async () => {
    const fetch = fakeFetch(json(VIEWER_BODY), json(SEARCH_BODY));
    const result = await client(fetch).fetchStats("user-1");

    expect(result).toEqual({
      ok: true,
      stats: {
        login: "octo-dev",
        createdAt: new Date("2020-03-04T05:06:07Z"),
        mergedPrs: 27,
        contributions: 321,
      },
    });
    expect(fetch.calls).toHaveLength(2);
    const search = JSON.parse(String(fetch.calls[1]?.init.body));
    expect(search.variables).toEqual({ q: "is:pr is:merged author:octo-dev" });
  });

  it("sends the token as a bearer Authorization header with POST to the GraphQL endpoint", async () => {
    const fetch = fakeFetch(json(VIEWER_BODY), json(SEARCH_BODY));
    await client(fetch).fetchStats("user-1");
    for (const call of fetch.calls) {
      expect(call.url).toBe(GITHUB_GRAPHQL_URL);
      expect(call.init.method).toBe("POST");
      expect(new Headers(call.init.headers).get("authorization")).toBe(`bearer ${FAKE_TOKEN}`);
    }
  });

  it("401 → asks the user to sign in again", async () => {
    const result = await client(fakeFetch(json({ message: "Bad credentials" }, { status: 401 }))).fetchStats("u");
    await expectFailure(result, /401/);
  });

  it("403 with x-ratelimit-remaining: 0 → rate limit", async () => {
    const response = json(
      { message: "API rate limit exceeded" },
      { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1767787200" } },
    );
    await expectFailure(await client(fakeFetch(response)).fetchStats("u"), /rate limit/i);
  });

  it("403 with retry-after (secondary limit) → rate limit with the wait", async () => {
    const response = json({ message: "secondary rate limit" }, { status: 403, headers: { "retry-after": "60" } });
    await expectFailure(await client(fakeFetch(response)).fetchStats("u"), /rate limit.*60 seconds/i);
  });

  it("403 without rate-limit headers → refused", async () => {
    await expectFailure(await client(fakeFetch(json({}, { status: 403 }))).fetchStats("u"), /403/);
  });

  it("429 → rate limit", async () => {
    await expectFailure(await client(fakeFetch(json({}, { status: 429 }))).fetchStats("u"), /rate limit/i);
  });

  it("5xx → HTTP status in the reason", async () => {
    await expectFailure(await client(fakeFetch(json({}, { status: 502 }))).fetchStats("u"), /HTTP 502/);
  });

  it("GraphQL errors body → GraphQL error", async () => {
    const body = { errors: [{ type: "INTERNAL", message: "Something went wrong" }] };
    await expectFailure(await client(fakeFetch(json(body))).fetchStats("u"), /GraphQL error: Something went wrong/);
  });

  it("GraphQL RATE_LIMITED error with HTTP 200 → rate limit", async () => {
    const body = { errors: [{ type: "RATE_LIMITED", message: "API rate limit exceeded for user." }] };
    const response = json(body, { headers: { "x-ratelimit-remaining": "0" } });
    await expectFailure(await client(fakeFetch(response)).fetchStats("u"), /rate limit/i);
  });

  it("an error on the second (search) request is reported too", async () => {
    const fetch = fakeFetch(json(VIEWER_BODY), json({}, { status: 429 }));
    await expectFailure(await client(fetch).fetchStats("u"), /rate limit/i);
  });

  it("malformed JSON → unreadable response", async () => {
    const response = new Response("<html>oops</html>", { status: 200 });
    await expectFailure(await client(fakeFetch(response)).fetchStats("u"), /not valid JSON/);
  });

  it("unexpected shape → shape error", async () => {
    const body = { data: { viewer: { login: "octo-dev", createdAt: "not a date" } } };
    await expectFailure(await client(fakeFetch(json(body))).fetchStats("u"), /unexpected shape/);
  });

  it("a login with search qualifiers is rejected by validation", async () => {
    const body = structuredClone(VIEWER_BODY);
    body.data.viewer.login = "octo is:private";
    await expectFailure(await client(fakeFetch(json(body))).fetchStats("u"), /unexpected shape/);
  });

  it("network error (fetch throws) → network reason", async () => {
    const fetch = fakeFetch(async () => {
      throw new TypeError("fetch failed");
    });
    await expectFailure(await client(fetch).fetchStats("u"), /network error/);
  });

  it("timeout → aborts and reports it", async () => {
    const hanging: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    await expectFailure(await client(hanging, FAKE_TOKEN, 20).fetchStats("u"), /did not answer in time/);
  });

  it("user without a token → no request, sign-in hint", async () => {
    const fetch = fakeFetch();
    await expectFailure(await client(fetch, null).fetchStats("u"), /No GitHub token/);
    expect(fetch.calls).toHaveLength(0);
  });

  it("token loader failure → failure, never throws", async () => {
    const live = createLiveGithubClient({
      fetch: fakeFetch(),
      loadToken: async () => {
        throw new Error("db down");
      },
    });
    await expectFailure(await live.fetchStats("u"), /Could not load the GitHub token/);
  });

  it("redacts the token if GitHub echoes it in an error message", async () => {
    const body = { errors: [{ message: `token ${FAKE_TOKEN} is invalid` }] };
    const result = await client(fakeFetch(json(body))).fetchStats("u");
    await expectFailure(result, /\[redacted\]/);
  });
});
