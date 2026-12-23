import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RATE_LIMIT_CLEANUP_BATCH, RATE_LIMITS, type RateLimitRule } from "@/config/rate-limits";
import { db } from "@/server/db";
import { blockedKeys } from "@/server/rate-limit/blocked-keys";
import { enforceRateLimit } from "@/server/rate-limit/guard";
import { postgresRateLimiter, type RateLimiter } from "@/server/rate-limit/limiter";
import { resetDb } from "../setup/reset-db";
import { TEST_NOW } from "../factories";

const RULE: RateLimitRule = { name: "test-rule", limit: 5, windowSeconds: 60, onError: "refuse", message: "Too many." };
const at = (seconds: number) => new Date(TEST_NOW.getTime() + seconds * 1000);
const hit = (key: string, seconds = 0, rule = RULE) => postgresRateLimiter.limit(key, rule, at(seconds));

async function hitTimes(times: number, key: string, seconds = 0): Promise<boolean[]> {
  const results: boolean[] = [];
  for (let i = 0; i < times; i++) results.push((await hit(key, seconds)).allowed);
  return results;
}

beforeEach(resetDb);
afterEach(() => vi.restoreAllMocks());

describe("postgresRateLimiter", () => {
  it("allows `limit` calls, then refuses with the seconds left in the window", async () => {
    expect(await hitTimes(5, "k")).toEqual([true, true, true, true, true]);
    expect(await hit("k", 20)).toEqual({ allowed: false, retryAfterSeconds: 40 });
  });

  it("lets exactly `limit` of many simultaneous calls through on a new key", async () => {
    const results = await Promise.all(Array.from({ length: 60 }, () => hit("burst")));

    expect(results.filter((result) => result.allowed)).toHaveLength(5);
    for (const result of results.filter((r) => !r.allowed)) {
      expect(result.retryAfterSeconds).toBeGreaterThan(0);
      expect(result.retryAfterSeconds).toBeLessThanOrEqual(60);
    }
  });

  it("lets exactly `limit` of many simultaneous calls through when an old window has just ended", async () => {
    await hitTimes(6, "burst");
    const results = await Promise.all(Array.from({ length: 60 }, () => hit("burst", 60)));
    expect(results.filter((result) => result.allowed)).toHaveLength(5);
  });

  it("starts a new window when the old one ends; refused calls do not extend it", async () => {
    await hitTimes(5, "k");
    expect(await hitTimes(3, "k", 59)).toEqual([false, false, false]);
    expect(await hitTimes(6, "k", 60)).toEqual([true, true, true, true, true, false]);
    expect(await hit("k", 60)).toEqual({ allowed: false, retryAfterSeconds: 60 });
  });

  it("counts keys separately", async () => {
    await hitTimes(6, "a");
    expect((await hit("a")).allowed).toBe(false);
    expect((await hit("b")).allowed).toBe(true);
  });

  it("asks the database once per full window; later refusals do not touch the row", async () => {
    await hitTimes(6, "k");
    // xmax changes when a statement locks the row, which the first refused call did.
    const before = await db.$queryRaw`SELECT xmin::text, xmax::text, * FROM "RateLimit"`;
    expect(await hitTimes(3, "k", 10)).toEqual([false, false, false]);
    expect(await db.$queryRaw`SELECT xmin::text, xmax::text, * FROM "RateLimit"`).toEqual(before);

    await db.rateLimit.deleteMany();
    expect(await hit("k", 20)).toEqual({ allowed: false, retryAfterSeconds: 40 });
    expect((await hit("k", 60)).allowed).toBe(true);
  });

  it("another server's refusal does not depend on this one's memory", async () => {
    await hitTimes(6, "k");
    blockedKeys.clear();
    expect(await hit("k", 20)).toEqual({ allowed: false, retryAfterSeconds: 40 });
  });

  it("deletes ended windows, a batch at a time, when a new window starts", async () => {
    await db.rateLimit.createMany({
      data: Array.from({ length: RATE_LIMIT_CLEANUP_BATCH + 3 }, (_, i) => ({ key: `old-${i}`, count: 1, expiresAt: at(-1) })),
    });
    await hit("live", -30);
    await db.rateLimit.updateMany({ where: { key: "live" }, data: { expiresAt: at(30) } });

    await hit("new-1");
    expect(await db.rateLimit.count({ where: { key: { startsWith: "old-" } } })).toBeLessThanOrEqual(3);
    await hit("new-2");

    const left = await db.rateLimit.findMany({ select: { key: true }, orderBy: { key: "asc" } });
    expect(left).toEqual([{ key: "live" }, { key: "new-1" }, { key: "new-2" }]);
  });
});

describe("enforceRateLimit", () => {
  const broken: RateLimiter = { limit: () => Promise.reject(new Error("relation does not exist: secret detail")) };

  it("turns a refusal into RATE_LIMITED with a message that says when to try again", async () => {
    for (let i = 0; i < RULE.limit; i++) expect(await enforceRateLimit(RULE, "u1", TEST_NOW)).toEqual({ ok: true });
    expect(await enforceRateLimit(RULE, "u1", at(15))).toEqual({
      ok: false,
      error: { code: "RATE_LIMITED", message: "Too many. Please try again in 45 seconds." },
      retryAfterSeconds: 45,
    });
  });

  it("onError allow: a broken limiter lets the call through and logs it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await enforceRateLimit({ ...RULE, onError: "allow" }, "u1", TEST_NOW, broken)).toEqual({ ok: true });
    expect(log).toHaveBeenCalledOnce();
  });

  it("onError refuse: a broken limiter refuses with a generic message and logs it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const result = await enforceRateLimit(RULE, "u1", TEST_NOW, broken);
    expect(result).toEqual({ ok: false, error: { code: "INTERNAL", message: "Something went wrong. Please try again." } });
    expect(log).toHaveBeenCalledOnce();
  });

  it("user actions refuse and public doors stay open when the limiter is broken", () => {
    const refuse = Object.values(RATE_LIMITS).filter((rule) => rule.onError === "refuse").map((rule) => rule.name);
    const { addTask, gateCheck, gateRecheck, joinRequest, postIdea, postUpdate, webhookSecret } = RATE_LIMITS;
    expect(refuse.sort()).toEqual([addTask, gateCheck, gateRecheck, joinRequest, postIdea, postUpdate, webhookSecret].map((rule) => rule.name).sort());
  });
});
