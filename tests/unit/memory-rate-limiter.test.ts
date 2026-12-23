import { describe, expect, it } from "vitest";
import { createMemoryRateLimiter } from "@/server/rate-limit/memory-limiter";

const RULE = { limit: 3, windowSeconds: 60 };
const START = Date.parse("2026-01-07T12:00:00.000Z");
const at = (seconds: number) => new Date(START + seconds * 1000);

describe("createMemoryRateLimiter", () => {
  it("allows `limit` calls, then refuses with the seconds left in the window", async () => {
    const limiter = createMemoryRateLimiter();
    for (let i = 0; i < 3; i++) expect(await limiter.limit("a", RULE, at(i))).toEqual({ allowed: true });
    expect(await limiter.limit("a", RULE, at(20))).toEqual({ allowed: false, retryAfterSeconds: 40 });
  });

  it("starts a new window when the old one ends; refused calls do not extend it", async () => {
    const limiter = createMemoryRateLimiter();
    for (let i = 0; i < 5; i++) await limiter.limit("a", RULE, at(0));
    expect((await limiter.limit("a", RULE, at(59))).allowed).toBe(false);
    for (let i = 0; i < 3; i++) expect((await limiter.limit("a", RULE, at(60))).allowed).toBe(true);
    expect((await limiter.limit("a", RULE, at(60))).allowed).toBe(false);
  });

  it("counts keys, and limiters, separately", async () => {
    const limiter = createMemoryRateLimiter();
    for (let i = 0; i < 4; i++) await limiter.limit("a", RULE, at(0));
    expect((await limiter.limit("b", RULE, at(0))).allowed).toBe(true);
    expect((await createMemoryRateLimiter().limit("a", RULE, at(0))).allowed).toBe(true);
  });

  it("forgets ended windows, also after a key was renewed", async () => {
    const limiter = createMemoryRateLimiter();
    await limiter.limit("renewed", RULE, at(0));
    await limiter.limit("old", RULE, at(1));
    await limiter.limit("renewed", RULE, at(60));
    await limiter.limit("new", RULE, at(61));
    expect(limiter.size()).toBe(2);
  });

  it("never holds more than its maximum of keys: the oldest window goes first", async () => {
    const limiter = createMemoryRateLimiter(2);
    for (let i = 0; i < 3; i++) await limiter.limit("a", RULE, at(0));
    await limiter.limit("b", RULE, at(1));
    await limiter.limit("c", RULE, at(2));
    expect(limiter.size()).toBe(2);
    expect((await limiter.limit("a", RULE, at(3))).allowed).toBe(true);
  });
});
