import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLogger } from "@/lib/logger";

type Sink = "debug" | "info" | "warn" | "error";
const SINKS: Sink[] = ["debug", "info", "warn", "error"];

let written: { sink: Sink; line: string }[] = [];

beforeEach(() => {
  written = [];
  for (const sink of SINKS) {
    vi.spyOn(console, sink).mockImplementation((line: string) => {
      written = [...written, { sink, line }];
    });
  }
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function production(level?: string): void {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("LOG_LEVEL", level);
}

const lastJson = () => JSON.parse(written.at(-1)!.line) as Record<string, unknown> & { fields: Record<string, unknown> };

describe("levels", () => {
  function logAll(): Sink[] {
    const log = createLogger("test");
    for (const level of SINKS) log[level]("hello");
    return written.map((entry) => entry.sink);
  }

  it.each([
    ["debug", ["debug", "info", "warn", "error"]],
    ["info", ["info", "warn", "error"]],
    ["warn", ["warn", "error"]],
    ["error", ["error"]],
    ["ERROR", ["error"]],
    [undefined, ["info", "warn", "error"]],
    ["loud", ["info", "warn", "error"]],
  ])("LOG_LEVEL=%s writes %j", (level, expected) => {
    production(level);
    expect(logAll()).toEqual(expected);
  });
});

describe("JSON lines in production", () => {
  beforeEach(() => production());

  it("writes one parseable line with timestamp, level, scope, message and fields", () => {
    createLogger("webhook", { requestId: "r-1" }).warn("first\nsecond", { status: 401, nested: { ok: false } });
    expect(written).toHaveLength(1);
    expect(written[0].line).not.toContain("\n");
    const { time, ...rest } = lastJson();
    expect(new Date(String(time)).toISOString()).toBe(time);
    expect(rest).toEqual({
      level: "warn",
      scope: "webhook",
      message: "first\nsecond",
      fields: { requestId: "r-1", status: 401, nested: { ok: false } },
    });
  });

  it("serialises an error with name, message, stack frames, Prisma code and cause", () => {
    const cause = new TypeError("inner");
    const error = Object.assign(new Error("outer", { cause }), { name: "PrismaClientKnownRequestError", code: "P2002" });
    createLogger("ideas").error("createIdea failed", { error });
    expect(lastJson().fields.error).toMatchObject({
      name: "PrismaClientKnownRequestError",
      message: "outer",
      code: "P2002",
      stack: expect.stringMatching(/^\s*at /),
      cause: { name: "TypeError", message: "inner" },
    });
  });

  it("keeps only the last paragraph of a Prisma message, which otherwise quotes the query arguments", () => {
    const error = Object.assign(new Error('Invalid `create()` invocation:\n{ data: { bio: "private words" } }\n\nArgument `x` is missing.'), {
      name: "PrismaClientValidationError",
    });
    createLogger("ideas").error("failed", { error });
    expect(written[0].line).not.toContain("private words");
    expect(written[0].line).toContain("Argument `x` is missing.");
  });

  it("keeps only the reason when Prisma leaves no blank line before it", () => {
    const message = 'Invalid `create()` invocation:\n{ data: { bio: "private words" } }\nArgument `x` is missing.';
    createLogger("ideas").error("failed", { error: Object.assign(new Error(message), { name: "PrismaClientValidationError" }) });
    expect(lastJson().fields.error).toMatchObject({ message: "Argument `x` is missing." });
  });

  it("drops the source excerpt Prisma prints in development", () => {
    const message = "\nInvalid `count()` invocation in\n/app/x.js:12:3\n\n  11 const a = 1;\n→ 12 await db.idea.count(\nDatabase `x` does not exist";
    createLogger("home").error("failed", { error: Object.assign(new Error(message), { name: "PrismaClientKnownRequestError" }) });
    expect(lastJson().fields.error).toMatchObject({ message: "Database `x` does not exist" });
  });

  it("never throws on circular, exotic or hostile values", () => {
    const circular: Record<string, unknown> = { n: BigInt(5), at: new Date(0), fn: () => 1, headers: new Headers({ cookie: "crumb" }) };
    circular.self = circular;
    const hostile = { get boom() { throw new Error("no"); } };
    const log = createLogger("test");
    expect(() => log.info("odd", { value: circular })).not.toThrow();
    expect(lastJson().fields.value).toEqual({ n: "5", at: "1970-01-01T00:00:00.000Z", fn: "[function]", headers: "[Headers]", self: "[circular]" });
    expect(() => log.info("hostile", { hostile })).not.toThrow();
    const topLevel = { get boom(): string { throw new Error("no"); } };
    expect(() => createLogger("test", { requestId: "r-1" }).info("hostile", topLevel)).not.toThrow();
    expect(lastJson().fields).toMatchObject({ requestId: "r-1" });
    expect(() => createLogger("test", topLevel).info("hostile context")).not.toThrow();
    expect(written).toHaveLength(4);
  });

  it("logs a thrown value that is not an Error, and the same object twice", () => {
    const shared = { a: 1 };
    createLogger("test").error("odd throw", { error: "just text", first: shared, second: shared });
    expect(lastJson().fields).toEqual({ error: "just text", first: { a: 1 }, second: { a: 1 } });
  });
});

describe("redaction", () => {
  beforeEach(() => production());

  it.each([
    "cookie", "Set-Cookie", "authorization", "access_token", "refreshToken", "clientSecret", "password",
    "session", "x-hub-signature-256", "body", "rawBody", "payload", "email", "apiKey", "DATABASE_URL", "pwd", "accessKey", "auth",
  ])("hides the value of the field %s at any depth", (key) => {
    createLogger("test").info("x", { [key]: "hush-1", deep: [{ [key]: { inner: "hush-2" } }] });
    expect(written[0].line).not.toContain("hush");
    expect(lastJson().fields[key]).toBe("[redacted]");
  });

  it("keeps ordinary identifiers", () => {
    const fields = { requestId: "r", userId: "u", teamId: "t", deliveryId: "d", reason: "invalid-signature", code: "P2002", author: "a" };
    createLogger("test").info("x", fields);
    expect(lastJson().fields).toEqual(fields);
  });

  it.each([
    ["an email address", "ana.dev+x@example.co.uk"],
    ["a connection string", "postgresql://app:pw@db.internal:5432/prod"],
    ["a GitHub token", "gho_0123456789abcdefghijABCDEFGHIJ012345"],
    ["a fine-grained token", "github_pat_0123456789abcdefghij_ABCDEFGHIJ"],
    ["a bearer header", "Bearer abc.def-ghi"],
    ["a JWT", "eyJhbGciOiJkaXIifQ.eyJzdWIiOiIxMjM0In0.c2lnbmF0dXJl"],
    ["an encrypted session token", "eyJhbGciOiJkaXIifQ..aXZpdml2.Y2lwaGVy.dGFn"],
    ["a session cookie", "__Secure-authjs.session-token=opaque-value"],
    ["a webhook signature", `sha256=${"ab".repeat(32)}`],
    ["a token in JSON", '"access_token":"opaque words"'],
    ["a secret in spaced JSON", '"client_secret": "opaque"'],
    ["a token in escaped JSON", '\\"refresh_token\\":\\"opaque\\"'],
    ["a URL-encoded email", "ana%40example.com"],
    ["a URL-encoded connection string", "postgresql%3A%2F%2Fapp%3Apw%40db.internal%3A5432%2Fprod"],
    ["an OAuth code in a URL", "code=0123456789abcdef"],
  ])("hides %s inside the message, a field and an error", (_name, value) => {
    createLogger("test").error(`saw ${value} here`, { note: `n ${value} n`, error: new Error(`e ${value} e`) });
    expect(written[0].line).not.toContain(value);
    expect(written[0].line).not.toMatch(/opaque|db\.internal/);
    expect(written[0].line).toMatch(/saw \W{0,4}\[redacted\]/);
  });

  it("hides the exact value of every secret environment variable", () => {
    vi.stubEnv("AUTH_SECRET", "plain looking words");
    vi.stubEnv("GITHUB_WEBHOOK_SECRET", "another-plain-value");
    vi.stubEnv("AUTH_SECRET_2", "previous plain words");
    createLogger("test").error("got plain looking words", { error: new Error("and another-plain-value, previous plain words") });
    expect(written[0].line).not.toMatch(/plain looking words|another-plain-value|previous plain words/);
  });

  it("hides a team's webhook secret by field name, and as name=value in text (D-034)", () => {
    const webhookSecret = "0123456789abcdef".repeat(4);
    createLogger("test").error(`webhookSecret=${webhookSecret}`, { webhookSecret, state: { data: { webhookSecret } } });
    expect(written[0].line).not.toContain(webhookSecret);
  });

  it("hides the database password on its own, as written and decoded", () => {
    vi.stubEnv("DATABASE_URL", "postgresql://app:swordfish%21s@db.internal/prod");
    createLogger("test").error("tried swordfish!s and swordfish%21s");
    expect(lastJson().message).toBe("tried [redacted] and [redacted]");
  });

  it("searches error names and field names too", () => {
    createLogger("test").error("x", { "ana@example.com": 1, error: Object.assign(new Error("m"), { name: "for ben@example.com" }) });
    expect(written[0].line).not.toContain("example.com");
  });

  it("cuts very long strings", () => {
    createLogger("test").info("x", { note: "word ".repeat(5_000) });
    expect(written[0].line.length).toBeLessThan(5_000);
  });
});

describe("readable format in development", () => {
  it("escapes control characters in the message, scope and field names", () => {
    vi.stubEnv("NODE_ENV", "development");
    createLogger("a\nb").info("one\ntwo\u001b[31m", { "k\nx": "v\u009b" });
    expect(written[0].line).not.toMatch(/[\p{Cc}]/u);
    expect(written[0].line).toContain("one\\u000atwo\\u001b[31m");
  });

  it("writes time, level, scope, message and fields, then the stack", () => {
    vi.stubEnv("NODE_ENV", "development");
    createLogger("gate").error("check failed", { userId: "u1", token: "hush", error: new Error("boom") });
    const [first, ...stack] = written[0].line.split("\n");
    expect(first).toMatch(/^\d\d:\d\d:\d\d\.\d{3} ERROR \[gate\] check failed userId="u1" token="\[redacted\]" error="Error: boom"$/);
    expect(stack[0]).toMatch(/^\s+at /);
  });
});
