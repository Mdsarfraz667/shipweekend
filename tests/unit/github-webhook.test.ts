import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { WEBHOOK_LIMITS } from "@/config/webhooks";
import { appOrigin, githubWebhookSecret } from "@/config/env";
import {
  cutText,
  describeRepoEvent,
  firstLine,
  isValidDeliveryId,
  normaliseRepoUrl,
  parseGithubDelivery,
  safeGithubUrl,
  signGithubPayload,
  toGithubWebhookEvent,
  verifyGithubSignature,
  type RepoEventData,
} from "@/lib/github-webhook";

// A fake secret for tests only; never a real value.
const SECRET = "unit-test-secret-not-real-0000";
const BODY = new TextEncoder().encode('{"zen":"Keep it logically awesome."}');
const hmacHex = (body: Uint8Array, secret = SECRET) => createHmac("sha256", secret).update(body).digest("hex");

const repo = { html_url: "https://github.com/Ana/Clock" };
const sender = { login: "ana-dev" };

function push(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    ref: "refs/heads/main",
    compare: "https://github.com/Ana/Clock/compare/abc...def",
    commits: [{ message: "Add clock screen\n\nLonger body" }, { message: "Fix tests" }, { message: "Docs" }],
    head_commit: { message: "Docs" },
    repository: repo,
    sender,
    ...overrides,
  });
}

function pullRequest(action: string, merged: boolean | null = false, extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    action,
    number: 7,
    pull_request: { title: "Clock screen", html_url: "https://github.com/Ana/Clock/pull/7", merged, ...extra },
    repository: repo,
    sender,
  });
}

function eventOf(result: ReturnType<typeof parseGithubDelivery>): RepoEventData {
  if (result.kind !== "event") throw new Error(`expected an event, got ${result.kind}`);
  return result.event;
}

describe("verifyGithubSignature", () => {
  it("accepts the HMAC SHA-256 of the raw body with the sha256= prefix", () => {
    expect(verifyGithubSignature(BODY, `sha256=${hmacHex(BODY)}`, SECRET)).toBe(true);
    expect(verifyGithubSignature(BODY, signGithubPayload(BODY, SECRET), SECRET)).toBe(true);
  });

  it("accepts upper-case hex (same bytes)", () => {
    expect(verifyGithubSignature(BODY, `sha256=${hmacHex(BODY).toUpperCase()}`, SECRET)).toBe(true);
  });

  it("rejects a signature made with another secret", () => {
    expect(verifyGithubSignature(BODY, `sha256=${hmacHex(BODY, "another-secret-not-real-0000")}`, SECRET)).toBe(false);
  });

  it("rejects a tampered body", () => {
    const tampered = new TextEncoder().encode('{"zen":"Keep it logically awesome!"}');
    expect(verifyGithubSignature(tampered, `sha256=${hmacHex(BODY)}`, SECRET)).toBe(false);
  });

  it("rejects the same JSON re-serialised with different whitespace", () => {
    const reserialised = new TextEncoder().encode(JSON.stringify(JSON.parse(new TextDecoder().decode(BODY)), null, 2));
    expect(verifyGithubSignature(reserialised, `sha256=${hmacHex(BODY)}`, SECRET)).toBe(false);
  });

  it("rejects a missing or empty header", () => {
    expect(verifyGithubSignature(BODY, null, SECRET)).toBe(false);
    expect(verifyGithubSignature(BODY, "", SECRET)).toBe(false);
  });

  it("rejects the sha1= prefix and a missing prefix", () => {
    const sha1 = createHmac("sha1", SECRET).update(BODY).digest("hex");
    expect(verifyGithubSignature(BODY, `sha1=${sha1}`, SECRET)).toBe(false);
    expect(verifyGithubSignature(BODY, `sha1=${hmacHex(BODY)}`, SECRET)).toBe(false);
    expect(verifyGithubSignature(BODY, hmacHex(BODY), SECRET)).toBe(false);
  });

  it("rejects a signature of a different length", () => {
    expect(verifyGithubSignature(BODY, `sha256=${hmacHex(BODY).slice(0, 62)}`, SECRET)).toBe(false);
    expect(verifyGithubSignature(BODY, `sha256=${hmacHex(BODY)}00`, SECRET)).toBe(false);
  });

  it("rejects non-hex characters of the right length", () => {
    const valid = hmacHex(BODY);
    expect(verifyGithubSignature(BODY, `sha256=${valid.slice(0, 63)}g`, SECRET)).toBe(false);
    expect(verifyGithubSignature(BODY, `sha256=${"z".repeat(64)}`, SECRET)).toBe(false);
  });

  it("rejects everything when the secret is empty", () => {
    expect(verifyGithubSignature(BODY, `sha256=${hmacHex(BODY, "")}`, "")).toBe(false);
  });
});

describe("headers", () => {
  it("accepts only ping, push and pull_request", () => {
    expect(toGithubWebhookEvent("ping")).toBe("ping");
    expect(toGithubWebhookEvent("push")).toBe("push");
    expect(toGithubWebhookEvent("pull_request")).toBe("pull_request");
    for (const other of ["issues", "PUSH", "pull_request_review", "", null]) expect(toGithubWebhookEvent(other)).toBeNull();
  });

  it("accepts GUID delivery ids only", () => {
    expect(isValidDeliveryId("72d3162e-cc78-11e3-81ab-4c9367dc0958")).toBe(true);
    expect(isValidDeliveryId(null)).toBe(false);
    expect(isValidDeliveryId("")).toBe(false);
    expect(isValidDeliveryId("abc def")).toBe(false);
    expect(isValidDeliveryId("<script>")).toBe(false);
    expect(isValidDeliveryId("a".repeat(65))).toBe(false);
  });
});

describe("normaliseRepoUrl", () => {
  it.each([
    ["https://github.com/ana/clock", "https://github.com/ana/clock"],
    ["https://GitHub.com/Ana/Clock", "https://github.com/ana/clock"],
    ["https://www.github.com/ana/clock", "https://github.com/ana/clock"],
    ["https://github.com/ana/clock/", "https://github.com/ana/clock"],
    ["https://github.com/ana/clock.git", "https://github.com/ana/clock"],
    ["https://github.com/ana/clock.git/", "https://github.com/ana/clock"],
    ["http://github.com/ana/clock", "https://github.com/ana/clock"],
    ["  https://github.com/ana/clock?tab=readme#top ", "https://github.com/ana/clock"],
    ["https://gitlab.example.com/Team/App.git", "https://gitlab.example.com/team/app"],
  ])("%s → %s", (input, expected) => {
    expect(normaliseRepoUrl(input)).toBe(expected);
  });

  it.each(["", "not a url", "javascript:alert(1)", "ftp://github.com/a/b", "https://github.com", "https://github.com/", "https://user:pw@github.com/a/b"])(
    "%s → null",
    (input) => expect(normaliseRepoUrl(input)).toBeNull(),
  );

  it("does not turn a different repository into a match", () => {
    expect(normaliseRepoUrl("https://github.com/ana/clock-two")).not.toBe(normaliseRepoUrl("https://github.com/ana/clock"));
    expect(normaliseRepoUrl("https://github.com/ana/clock/tree/main")).not.toBe(normaliseRepoUrl("https://github.com/ana/clock"));
  });
});

describe("safeGithubUrl", () => {
  it("keeps https://github.com/ links only", () => {
    expect(safeGithubUrl("https://github.com/a/b/pull/1")).toBe("https://github.com/a/b/pull/1");
    for (const bad of [
      "http://github.com/a/b",
      "https://github.com.evil.example/a",
      "https://evil.example/https://github.com/",
      "javascript:alert(1)",
      "https://gist.github.com/a",
      `https://github.com/${"a".repeat(600)}`,
      "",
      null,
      undefined,
    ]) {
      expect(safeGithubUrl(bad)).toBeNull();
    }
  });
});

describe("text", () => {
  it("cuts to the limit, marks the cut and never splits an emoji", () => {
    expect(cutText("short", 10)).toBe("short");
    expect(cutText("a".repeat(250), 200)).toHaveLength(200);
    expect(cutText("a".repeat(250), 200).endsWith("…")).toBe(true);
    const emoji = "😀".repeat(250);
    expect(Array.from(cutText(emoji, 200))).toHaveLength(200);
  });

  it("takes the first non-empty line and drops control characters", () => {
    expect(firstLine("\n\n  Fix it  \nmore", 200)).toBe("Fix it");
    expect(firstLine("a\u0000b\u0007c", 200)).toBe("abc");
    expect(firstLine("   \n  ", 200)).toBeNull();
  });
});

describe("parseGithubDelivery", () => {
  it("maps a ping", () => {
    const result = parseGithubDelivery("ping", JSON.stringify({ zen: "Hi", hook_id: 1, repository: repo, sender }));
    expect(result).toEqual({
      kind: "event",
      repoUrl: "https://github.com/ana/clock",
      event: { type: "PING", actorLogin: "ana-dev", branch: null, commitCount: null, commitMessage: null, prNumber: null, prTitle: null, url: null },
    });
  });

  it("maps a push with several commits: branch, count, first commit's first line, compare link", () => {
    const event = eventOf(parseGithubDelivery("push", push()));
    expect(event).toMatchObject({
      type: "PUSH",
      actorLogin: "ana-dev",
      branch: "main",
      commitCount: 3,
      commitMessage: "Add clock screen",
      url: "https://github.com/Ana/Clock/compare/abc...def",
    });
    expect(describeRepoEvent(event)).toBe("ana-dev pushed 3 commits to main: “Add clock screen”");
  });

  it("maps a push with one commit and keeps nested branch names", () => {
    const event = eventOf(parseGithubDelivery("push", push({ ref: "refs/heads/feat/clock", commits: [{ message: "One" }] })));
    expect(event).toMatchObject({ branch: "feat/clock", commitCount: 1, commitMessage: "One" });
    expect(describeRepoEvent(event)).toBe("ana-dev pushed 1 commit to feat/clock: “One”");
  });

  it("maps a push with no commits (new branch at an existing commit)", () => {
    const event = eventOf(parseGithubDelivery("push", push({ commits: [], head_commit: null })));
    expect(event).toMatchObject({ commitCount: 0, commitMessage: null });
    expect(describeRepoEvent(event)).toBe("ana-dev pushed to main");
  });

  it("caps the commit count", () => {
    const commits = Array.from({ length: WEBHOOK_LIMITS.commitCountMax + 5 }, () => ({ message: "x" }));
    expect(eventOf(parseGithubDelivery("push", push({ commits }))).commitCount).toBe(WEBHOOK_LIMITS.commitCountMax);
  });

  it("ignores tag pushes, branch deletions and other refs", () => {
    expect(parseGithubDelivery("push", push({ ref: "refs/tags/v1.0" }))).toEqual({ kind: "ignored" });
    expect(parseGithubDelivery("push", push({ deleted: true, commits: [] }))).toEqual({ kind: "ignored" });
    expect(parseGithubDelivery("push", push({ ref: "refs/notes/commits" }))).toEqual({ kind: "ignored" });
  });

  it("drops a compare link that is not on github.com", () => {
    expect(eventOf(parseGithubDelivery("push", push({ compare: "https://evil.example/compare" }))).url).toBeNull();
    expect(eventOf(parseGithubDelivery("push", push({ compare: "javascript:alert(1)" }))).url).toBeNull();
  });

  it("maps pull_request opened, merged and closed without merging", () => {
    const opened = eventOf(parseGithubDelivery("pull_request", pullRequest("opened")));
    expect(opened).toMatchObject({ type: "PULL_REQUEST_OPENED", prNumber: 7, prTitle: "Clock screen", url: "https://github.com/Ana/Clock/pull/7" });
    expect(describeRepoEvent(opened)).toBe("ana-dev opened pull request #7: “Clock screen”");

    const merged = eventOf(parseGithubDelivery("pull_request", pullRequest("closed", true)));
    expect(merged.type).toBe("PULL_REQUEST_MERGED");
    expect(describeRepoEvent(merged)).toBe("ana-dev merged pull request #7: “Clock screen”");

    const closed = eventOf(parseGithubDelivery("pull_request", pullRequest("closed", false)));
    expect(closed.type).toBe("PULL_REQUEST_CLOSED");
    expect(describeRepoEvent(closed)).toBe("ana-dev closed pull request #7 without merging: “Clock screen”");
  });

  it("ignores other pull request actions", () => {
    for (const action of ["edited", "synchronize", "reopened", "labeled"]) {
      expect(parseGithubDelivery("pull_request", pullRequest(action))).toEqual({ kind: "ignored" });
    }
  });

  it("refuses malformed JSON and wrong shapes", () => {
    expect(parseGithubDelivery("push", "{not json")).toEqual({ kind: "invalid" });
    expect(parseGithubDelivery("push", "null")).toEqual({ kind: "invalid" });
    expect(parseGithubDelivery("push", JSON.stringify({ ref: 1, sender }))).toEqual({ kind: "invalid" });
    expect(parseGithubDelivery("pull_request", JSON.stringify({ action: "opened", number: -1, pull_request: { title: "x" }, sender }))).toEqual({
      kind: "invalid",
    });
    expect(parseGithubDelivery("ping", JSON.stringify({ zen: "hi" }))).toEqual({ kind: "invalid" });
  });

  it("refuses sender logins that GitHub would never issue, but accepts app bots", () => {
    for (const login of ["<script>", "-ana", "ana-", "a--b", "a".repeat(40), "", "ana dev"]) {
      expect(parseGithubDelivery("ping", JSON.stringify({ repository: repo, sender: { login } }))).toEqual({ kind: "invalid" });
    }
    expect(eventOf(parseGithubDelivery("ping", JSON.stringify({ repository: repo, sender: { login: "a".repeat(39) } }))).actorLogin).toHaveLength(39);
    expect(eventOf(parseGithubDelivery("ping", JSON.stringify({ repository: repo, sender: { login: "dependabot[bot]" } }))).actorLogin).toBe(
      "dependabot[bot]",
    );
  });

  it("keeps hostile text as plain text and cuts long titles and messages to 200 characters", () => {
    const hostile = `<script>alert("x")</script><img src=x onerror=alert(1)>${"A".repeat(500)}`;
    const pr = eventOf(parseGithubDelivery("pull_request", pullRequest("opened", false, { title: hostile })));
    expect(pr.prTitle).toHaveLength(WEBHOOK_LIMITS.textMax);
    expect(pr.prTitle?.startsWith('<script>alert("x")</script>')).toBe(true);

    const p = eventOf(parseGithubDelivery("push", push({ commits: [{ message: `${"B".repeat(300)}\nsecond line` }] })));
    expect(p.commitMessage).toHaveLength(WEBHOOK_LIMITS.textMax);
    expect(p.commitMessage).not.toContain("second line");

    const longBranch = eventOf(parseGithubDelivery("push", push({ ref: `refs/heads/${"b".repeat(400)}` })));
    expect(Array.from(longBranch.branch ?? "")).toHaveLength(WEBHOOK_LIMITS.branchMax);
  });

  it("gives no repository URL when the payload has none (organisation hooks)", () => {
    const result = parseGithubDelivery("ping", JSON.stringify({ zen: "hi", sender }));
    expect(result).toMatchObject({ kind: "event", repoUrl: null });
  });
});

describe("webhook configuration", () => {
  it("treats a missing or short secret as not configured", () => {
    expect(githubWebhookSecret({})).toBeNull();
    expect(githubWebhookSecret({ GITHUB_WEBHOOK_SECRET: "" })).toBeNull();
    expect(githubWebhookSecret({ GITHUB_WEBHOOK_SECRET: "x".repeat(15) })).toBeNull();
    expect(githubWebhookSecret({ GITHUB_WEBHOOK_SECRET: "x".repeat(16) })).toBe("x".repeat(16));
  });

  it("builds the app origin from AUTH_URL", () => {
    expect(appOrigin({ AUTH_URL: "https://ship.example.com/some/path" })).toBe("https://ship.example.com");
    expect(appOrigin({ AUTH_URL: "http://localhost:3000" })).toBe("http://localhost:3000");
    expect(appOrigin({ AUTH_URL: "javascript:alert(1)" })).toBeNull();
    expect(appOrigin({ AUTH_URL: "nonsense" })).toBeNull();
    expect(appOrigin({})).toBeNull();
  });
});
