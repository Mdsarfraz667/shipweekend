/**
 * A limiter query that the database cuts off (src/config/database.ts) follows the rule's
 * onError, and is logged; it never becomes an unhandled 500 (docs/DECISIONS.md D-030).
 */
import { Client } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/webhooks/github/route";
import { DB_TIMEOUTS } from "@/config/database";
import { RATE_LIMITS } from "@/config/rate-limits";
import { rateLimitKey } from "@/lib/rate-limit";
import { db } from "@/server/db";
import { enforceRateLimit } from "@/server/rate-limit/guard";
import type { RateLimiter } from "@/server/rate-limit/limiter";
import { postUpdate } from "@/server/services/teams";
import { createIdeaWithTeam, createUser, TEST_NOW, testDeps } from "../factories";
import { resetDb } from "../setup/reset-db";

const ADDRESS = "203.0.113.50";
const SECRET = "integration-secret-not-real-0000";
const GENERIC = { code: "INTERNAL", message: "Something went wrong. Please try again." };

let holder: Client;
let errors: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  await resetDb();
  vi.stubEnv("GITHUB_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("NODE_ENV", "production");
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  holder = new Client({ connectionString: process.env.DATABASE_URL });
  await holder.connect();
});
afterEach(async () => {
  await holder.end();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const loggedFields = () => errors.mock.calls.map(([line]: unknown[]) => JSON.parse(String(line)).fields as unknown);

describe("a counter row that stays locked", () => {
  it("lets the webhook go on to the signature check, and refuses an update, after the lock timeout", async () => {
    const owner = await createUser();
    const { team } = await createIdeaWithTeam({ ownerId: owner.id });
    const keys = [rateLimitKey(RATE_LIMITS.webhook, ADDRESS), rateLimitKey(RATE_LIMITS.postUpdate, owner.id)];
    await db.rateLimit.createMany({ data: keys.map((key) => ({ key, count: 1, expiresAt: new Date(Date.now() + 60_000) })) });
    await holder.query("BEGIN");
    await holder.query(`SELECT 1 FROM "RateLimit" FOR UPDATE`);

    const request = new Request("http://localhost/api/webhooks/github", {
      method: "POST",
      body: "{}",
      headers: { "x-forwarded-for": ADDRESS, "x-hub-signature-256": "sha256=bad" },
    });
    const [webhook, update] = await Promise.all([
      POST(request),
      postUpdate(owner.id, { teamId: team.id, body: "Auth works." }, testDeps()),
    ]);

    expect(webhook.status).toBe(401);
    expect(update).toEqual({ ok: false, error: GENERIC });
    expect(await db.progressUpdate.count()).toBe(0);
    expect(loggedFields()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ rule: "webhook", onError: "allow", sqlState: "55P03" }),
        expect.objectContaining({ rule: "post-update", onError: "refuse", sqlState: "55P03" }),
      ]),
    );
    const text = JSON.stringify(errors.mock.calls);
    expect(text).not.toContain(ADDRESS);
    expect(text).not.toContain(owner.id);
  }, DB_TIMEOUTS.lock_timeout * 4);
});

describe("a limiter query that times out", () => {
  /** PostgreSQL really cancels this one (57014), after 50 ms instead of 12 s. */
  const cancelled: RateLimiter = {
    limit: async () => {
      await db.$transaction([db.$executeRaw`SET LOCAL statement_timeout = 50`, db.$queryRaw`SELECT 1 FROM pg_sleep(5)`]);
      return { allowed: true };
    },
  };
  /** What pg throws when no connection comes free in time. */
  const noConnection: RateLimiter = { limit: () => Promise.reject(new Error("timeout exceeded when trying to connect")) };

  it.each([
    { name: "statement timeout", limiter: cancelled, fields: { sqlState: "57014" } },
    { name: "no free connection", limiter: noConnection, fields: { error: "Error" } },
  ])("$name: allow rules let the call through, refuse rules refuse it", async ({ limiter, fields }) => {
    expect(await enforceRateLimit(RATE_LIMITS.signInStart, "a", TEST_NOW, limiter)).toEqual({ ok: true });
    expect(await enforceRateLimit(RATE_LIMITS.postIdea, "u", TEST_NOW, limiter)).toEqual({ ok: false, error: GENERIC });
    expect(loggedFields()).toMatchObject([fields, fields]);
  });
});
