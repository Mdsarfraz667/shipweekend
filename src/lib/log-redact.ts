/*
 * Turns anything passed to the logger into plain JSON values without secrets or personal
 * data (docs/DECISIONS.md D-031). Two nets: fields whose NAME looks sensitive are dropped
 * whole, and every remaining string is searched for secret-looking VALUES.
 */

export const REDACTED = "[redacted]";

/** Longest string kept, after redaction. */
const MAX_STRING = 2_000;
/** Longest input searched for secrets; anything after it is dropped, never written unsearched. */
const MAX_SEARCHED = 10_000;
const MAX_DEPTH = 6;
const MAX_STACK_FRAMES = 15;
/** Shorter values are not searched for: replacing them would garble ordinary words. */
const MIN_SECRET_LENGTH = 8;

const SENSITIVE_KEY =
  /cookie|authorization|^auth$|token|secret|password|passwd|pwd|credential|session|signature|jwt|email|payload|body$|(?:api|access)[-_]?key|database_?url/i;

/** Environment variables whose exact value must never appear in a log line. */
const SECRET_ENV_NAMES = [
  "DATABASE_URL",
  "TEST_DATABASE_URL",
  "BACKUP_DATABASE_URL",
  "RESTORE_DATABASE_URL",
  "AUTH_SECRET",
  // Auth.js uses these only when AUTH_SECRET is unset, and the app never reads them. Hidden all the
  // same: whoever sets one puts a real, perhaps older, secret in it.
  "AUTH_SECRET_1",
  "AUTH_SECRET_2",
  "AUTH_SECRET_3",
  "AUTH_GITHUB_SECRET",
  "GITHUB_WEBHOOK_SECRET",
] as const;

const SENSITIVE_VALUES: readonly RegExp[] = [
  // URLs with credentials, and any PostgreSQL URL (its host is private too).
  /\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s/@"'`]{1,500}@[^\s"'`]+/gi,
  /\bpostgres(?:ql)?:\/\/[^\s"'`]+/gi,
  // The same, URL-encoded (a URL inside another URL's query string).
  /\b[a-z][a-z0-9+.-]{0,30}%3A%2F%2F[^\s"'`&]{1,500}%40[^\s"'`&]+/gi,
  /\bpostgres(?:ql)?%3A%2F%2F[^\s"'`&]+/gi,
  // GitHub tokens, Authorization values, JWTs (signed or encrypted), Auth.js cookies.
  /\b(?:gh[a-z]_|github_pat_)\w{16,}/g,
  /\b(?:Bearer\s+[\w.~+/=-]{8,}|Basic\s+[\w+/=-]{16,})/gi,
  /\beyJ[\w-]+\.[\w-]*\.[\w.-]+/g,
  /(?:__Secure-|__Host-)?authjs\.[\w.-]+=[^\s;]+/g,
  // Webhook signatures, and secrets as name=value or JSON ("access_token": "…", also escaped).
  /\bsha(?:1|256)=[0-9a-f]+/gi,
  /(?<![a-z])(?:access_token|refresh_token|id_token|client_secret|webhook_?secret|password|secret|token)\\?["']?\s{0,5}[:=]\s{0,5}(?:\\?"[^"\\]*\\?"|'[^']*'|[^\s&"'`,}]+)/gi,
  /\b(?:code|state)=[^\s&"'`]{10,}/gi,
  // Email addresses. The last label is letters only, so "next@16.5.3" in a stack stays.
  /[\w.%+-]{1,64}(?:@|%40)(?:[a-z0-9-]{1,63}\.){1,5}[a-z]{2,24}\b/gi,
];

/** The password inside a database URL, as written and decoded: drivers report it on its own. */
function passwordsIn(url: string): string[] {
  try {
    const { password } = new URL(url);
    // PostgreSQL's default for local databases is an ordinary word, not a secret.
    return password === "" || password === "postgres" ? [] : [password, decodeURIComponent(password)];
  } catch {
    return [];
  }
}

/** Longest first, so a whole URL is replaced before the password inside it. */
function secretValues(): string[] {
  return SECRET_ENV_NAMES.flatMap((name) => {
    const value = process.env[name] ?? "";
    return name.endsWith("DATABASE_URL") ? [value, ...passwordsIn(value)] : [value];
  })
    .filter((value) => value.length >= MIN_SECRET_LENGTH)
    .toSorted((a, b) => b.length - a.length);
}

export function redactText(text: string): string {
  const withoutEnv = secretValues().reduce((current, secret) => current.split(secret).join(REDACTED), text.slice(0, MAX_SEARCHED));
  const clean = SENSITIVE_VALUES.reduce((current, pattern) => current.replace(pattern, REDACTED), withoutEnv);
  return clean.length > MAX_STRING ? `${clean.slice(0, MAX_STRING)}…` : clean;
}

/** A line of the source excerpt Prisma prints in development: "→ 12   await db.idea.count(". */
const CODE_FRAME_LINE = /^\s*(?:→\s*)?\d+\s/;

/** Prisma quotes the whole query, with its arguments, before the reason: keep the reason only. */
function errorMessage(error: Error): string {
  if (!error.name.startsWith("PrismaClient")) return error.message;
  const lines = (error.message.trim().split(/\n\s*\n/).at(-1) ?? "").split("\n").filter((line) => !CODE_FRAME_LINE.test(line));
  // No blank line before the reason: the query is still in front of it, the reason is the last line.
  return (/^\s*Invalid `/.test(lines[0] ?? "") ? lines.slice(-1) : lines).join("\n");
}

/** Frames only: the first lines of `stack` repeat the unfiltered message. */
function stackFrames(error: Error): string | undefined {
  const frames = (error.stack ?? "").split("\n").filter((line) => /^\s+at /.test(line));
  return frames.length > 0 ? frames.slice(0, MAX_STACK_FRAMES).join("\n") : undefined;
}

/** Fixed properties only: libraries hang queries, rows and responses on error objects. */
function sanitiseError(error: Error, seen: readonly object[]): Record<string, unknown> {
  const code = "code" in error && (typeof error.code === "string" || typeof error.code === "number") ? error.code : undefined;
  const stack = stackFrames(error);
  return {
    name: redactText(error.name),
    message: redactText(errorMessage(error)),
    ...(code === undefined ? {} : { code: typeof code === "string" ? redactText(code) : code }),
    ...(stack ? { stack: redactText(stack) } : {}),
    ...(error.cause instanceof Error ? { cause: sanitise(error.cause, seen) } : {}),
  };
}

function isPlainObject(value: object): value is Record<string, unknown> {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function sanitiseObject(value: object, seen: readonly object[]): unknown {
  if (seen.includes(value)) return "[circular]";
  if (seen.length >= MAX_DEPTH) return "[too deep]";
  const path = [...seen, value];
  if (value instanceof Error) return sanitiseError(value, path);
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "[invalid date]" : value.toISOString();
  if (Array.isArray(value)) return value.map((item) => sanitise(item, path));
  // Request, Headers, Map, Prisma rows with a class…: say what it was, never what it held.
  if (!isPlainObject(value)) return `[${value.constructor?.name ?? "object"}]`;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [redactText(key), SENSITIVE_KEY.test(key) ? REDACTED : sanitise(item, path)]),
  );
}

/** Any value → a JSON-safe value with secrets removed. May throw on hostile getters. */
export function sanitise(value: unknown, seen: readonly object[] = []): unknown {
  if (typeof value === "string") return redactText(value);
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "function" || typeof value === "symbol") return `[${typeof value}]`;
  if (typeof value === "object" && value !== null) return sanitiseObject(value, seen);
  return value;
}
