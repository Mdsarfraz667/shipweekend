/**
 * GitHub webhook deliveries (F-16, docs/DECISIONS.md D-024). Pure: no database, no
 * network, no environment. The route verifies the signature with `verifyGithubSignature`
 * over the raw bytes BEFORE anything is parsed, then `parseGithubDelivery` turns the
 * JSON into the few short fields that are stored.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { GITHUB_WEBHOOK_EVENTS, WEBHOOK_LIMITS } from "@/config/webhooks";

// ---------- signature ----------

/** `sha256=` + 64 lowercase or uppercase hex digits; anything else is refused unread. */
const SIGNATURE_PATTERN = /^sha256=([0-9a-fA-F]{64})$/;

/**
 * True when `header` is `sha256=<HMAC-SHA256(secret, rawBody)>`. The comparison runs in
 * constant time on two 32-byte buffers; a missing header, another prefix (`sha1=`), a
 * different length or non-hex characters are rejected before comparing.
 */
export function verifyGithubSignature(rawBody: Uint8Array, header: string | null, secret: string): boolean {
  if (!header || !secret) return false;
  const match = SIGNATURE_PATTERN.exec(header);
  if (!match) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  const given = Buffer.from(match[1], "hex");
  if (given.length !== expected.length) return false;
  return timingSafeEqual(given, expected);
}

/** The header value GitHub would send for `rawBody` (used by tests and the e2e spec). */
export function signGithubPayload(rawBody: Uint8Array | string, secret: string): string {
  return `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
}

// ---------- headers ----------

export type GithubWebhookEvent = (typeof GITHUB_WEBHOOK_EVENTS)[number];

/** `X-GitHub-Event` → one of the accepted events, or null (the route answers 204). */
export function toGithubWebhookEvent(header: string | null): GithubWebhookEvent | null {
  return GITHUB_WEBHOOK_EVENTS.find((event) => event === header) ?? null;
}

const DELIVERY_ID_PATTERN = new RegExp(`^[A-Za-z0-9-]{1,${WEBHOOK_LIMITS.deliveryIdMax}}$`);

/** `X-GitHub-Delivery` is a GUID; anything else is refused (400). */
export function isValidDeliveryId(value: string | null): value is string {
  return value !== null && DELIVERY_ID_PATTERN.test(value);
}

// ---------- repository URLs ----------

/**
 * Canonical form used to match a delivery's `repository.html_url` to `Team.repoUrl`:
 * https, lowercase host without `www.`, lowercase path without a trailing slash or `.git`,
 * no query or fragment. Null when the value is not an http(s) URL with a path.
 *   "https://www.GitHub.com/Ana/Clock.git/" → "https://github.com/ana/clock"
 */
export function normaliseRepoUrl(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (!host) return null;
  const path = url.pathname
    .toLowerCase()
    .replace(/\/+$/, "")
    .replace(/\.git$/, "")
    .replace(/\/+$/, "");
  if (!path) return null;
  return `https://${host}${url.port ? `:${url.port}` : ""}${path}`;
}

const GITHUB_URL_PREFIX = "https://github.com/";
const URL_MAX = 500;

/** The URL itself when it is a well-formed `https://github.com/...` link; otherwise null. */
export function safeGithubUrl(value: string | null | undefined): string | null {
  if (!value || value.length > URL_MAX || !value.startsWith(GITHUB_URL_PREFIX)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.hostname !== "github.com" || url.username || url.password) return null;
  } catch {
    return null;
  }
  return value;
}

// ---------- text ----------

// Control characters are dropped: PostgreSQL refuses NUL in text, and the rest are noise.
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

/** At most `max` characters (code points, so emoji are never split); "…" marks a cut. */
export function cutText(value: string, max: number): string {
  const chars = Array.from(value);
  if (chars.length <= max) return value;
  return `${chars.slice(0, max - 1).join("").trimEnd()}…`;
}

/** First non-empty line, without control characters, cut to `max`. Empty → null. */
export function firstLine(value: string, max: number): string | null {
  const line = value
    .replace(CONTROL_CHARACTERS, "")
    .split(/\r?\n/)
    .map((part) => part.trim())
    .find((part) => part.length > 0);
  return line ? cutText(line, max) : null;
}

// ---------- payload schemas ----------

/**
 * GitHub logins: 1–39 characters, letters, digits and single hyphens, not starting or
 * ending with a hyphen. Apps act as "<slug>[bot]" (e.g. dependabot[bot]), which is allowed.
 */
export const GITHUB_LOGIN_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}(?:\[bot\])?$/;

const sender = z.object({ login: z.string().regex(GITHUB_LOGIN_PATTERN) });
// Optional: an organisation-level hook has no repository; such deliveries match no team (202).
const repository = z.object({ html_url: z.string().max(URL_MAX) }).optional();

const pingSchema = z.object({ sender, repository });

const pushSchema = z.object({
  ref: z.string().max(1000),
  deleted: z.boolean().optional(),
  compare: z.string().nullish(),
  commits: z.array(z.object({ message: z.string() })).default([]),
  head_commit: z.object({ message: z.string() }).nullish(),
  sender,
  repository,
});

const pullRequestSchema = z.object({
  action: z.string().max(100),
  number: z.number().int().positive().max(2_147_483_647),
  pull_request: z.object({
    title: z.string(),
    html_url: z.string().nullish(),
    merged: z.boolean().nullish(),
  }),
  sender,
  repository,
});

// ---------- payload → stored event ----------

/** Same values as the Prisma enum `RepoEventType`. */
export type RepoEventKind = "PING" | "PUSH" | "PULL_REQUEST_OPENED" | "PULL_REQUEST_MERGED" | "PULL_REQUEST_CLOSED";

/** Everything stored about one delivery, already validated and cut. */
export type RepoEventData = {
  type: RepoEventKind;
  actorLogin: string;
  branch: string | null;
  commitCount: number | null;
  commitMessage: string | null;
  prNumber: number | null;
  prTitle: string | null;
  url: string | null;
};

export type ParsedDelivery =
  /** `repoUrl` is the normalised `repository.html_url`, or null when there is none. */
  | { kind: "event"; repoUrl: string | null; event: RepoEventData }
  /** Valid, but not something we show (tag push, branch deletion, PR "edited", …): 204. */
  | { kind: "ignored" }
  /** Not JSON, or not the shape GitHub sends for this event: 400. */
  | { kind: "invalid" };

const EMPTY_DETAILS = {
  branch: null,
  commitCount: null,
  commitMessage: null,
  prNumber: null,
  prTitle: null,
  url: null,
} as const;

const BRANCH_PREFIX = "refs/heads/";

function repoUrlOf(repo: { html_url: string } | undefined): string | null {
  return repo ? normaliseRepoUrl(repo.html_url) : null;
}

function parseJson(rawBody: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(rawBody) };
  } catch {
    return { ok: false };
  }
}

function fromPing(value: unknown): ParsedDelivery {
  const parsed = pingSchema.safeParse(value);
  if (!parsed.success) return { kind: "invalid" };
  const { sender: who, repository: repo } = parsed.data;
  return { kind: "event", repoUrl: repoUrlOf(repo), event: { type: "PING", actorLogin: who.login, ...EMPTY_DETAILS } };
}

function fromPush(value: unknown): ParsedDelivery {
  const parsed = pushSchema.safeParse(value);
  if (!parsed.success) return { kind: "invalid" };
  const push = parsed.data;
  // Tag pushes and branch deletions are not "work"; anything outside refs/heads/ neither.
  if (push.deleted || !push.ref.startsWith(BRANCH_PREFIX)) return { kind: "ignored" };
  const branch = firstLine(push.ref.slice(BRANCH_PREFIX.length), WEBHOOK_LIMITS.branchMax);
  if (!branch) return { kind: "ignored" };
  const firstMessage = push.commits[0]?.message ?? push.head_commit?.message ?? null;
  return {
    kind: "event",
    repoUrl: repoUrlOf(push.repository),
    event: {
      ...EMPTY_DETAILS,
      type: "PUSH",
      actorLogin: push.sender.login,
      branch,
      commitCount: Math.min(push.commits.length, WEBHOOK_LIMITS.commitCountMax),
      commitMessage: firstMessage === null ? null : firstLine(firstMessage, WEBHOOK_LIMITS.textMax),
      url: safeGithubUrl(push.compare),
    },
  };
}

function pullRequestType(action: string, merged: boolean): RepoEventKind | null {
  if (action === "opened") return "PULL_REQUEST_OPENED";
  if (action === "closed") return merged ? "PULL_REQUEST_MERGED" : "PULL_REQUEST_CLOSED";
  return null;
}

function fromPullRequest(value: unknown): ParsedDelivery {
  const parsed = pullRequestSchema.safeParse(value);
  if (!parsed.success) return { kind: "invalid" };
  const pr = parsed.data;
  const type = pullRequestType(pr.action, pr.pull_request.merged === true);
  if (!type) return { kind: "ignored" };
  return {
    kind: "event",
    repoUrl: repoUrlOf(pr.repository),
    event: {
      ...EMPTY_DETAILS,
      type,
      actorLogin: pr.sender.login,
      prNumber: pr.number,
      prTitle: firstLine(pr.pull_request.title, WEBHOOK_LIMITS.textMax),
      url: safeGithubUrl(pr.pull_request.html_url),
    },
  };
}

/** Raw (already signature-checked) body of one delivery → what to store, or why not. */
export function parseGithubDelivery(event: GithubWebhookEvent, rawBody: string): ParsedDelivery {
  const json = parseJson(rawBody);
  if (!json.ok) return { kind: "invalid" };
  if (event === "ping") return fromPing(json.value);
  if (event === "push") return fromPush(json.value);
  return fromPullRequest(json.value);
}

// ---------- display ----------

function quoted(text: string | null): string {
  return text ? `: “${text}”` : "";
}

/** The plain sentence shown on the team page ("ana pushed 3 commits to main: “Add clock”"). */
export function describeRepoEvent(event: Omit<RepoEventData, "url">): string {
  const who = event.actorLogin;
  switch (event.type) {
    case "PING":
      return `${who} connected the repository webhook`;
    case "PUSH": {
      const count = event.commitCount ?? 0;
      const branch = event.branch ?? "a branch";
      if (count === 0) return `${who} pushed to ${branch}`;
      const commits = count >= WEBHOOK_LIMITS.commitCountMax ? `${count}+ commits` : count === 1 ? "1 commit" : `${count} commits`;
      return `${who} pushed ${commits} to ${branch}${quoted(event.commitMessage)}`;
    }
    case "PULL_REQUEST_OPENED":
      return `${who} opened pull request #${event.prNumber}${quoted(event.prTitle)}`;
    case "PULL_REQUEST_MERGED":
      return `${who} merged pull request #${event.prNumber}${quoted(event.prTitle)}`;
    case "PULL_REQUEST_CLOSED":
      return `${who} closed pull request #${event.prNumber} without merging${quoted(event.prTitle)}`;
  }
}
