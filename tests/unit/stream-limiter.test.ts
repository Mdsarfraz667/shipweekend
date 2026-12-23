import { describe, expect, it } from "vitest";
import { createStreamLimiter } from "@/server/live/stream-limiter";

describe("createStreamLimiter", () => {
  it("gives out slots up to the cap, then refuses", () => {
    const limiter = createStreamLimiter();
    expect(limiter.acquire("user:a", 2)).toBeTypeOf("function");
    expect(limiter.acquire("user:a", 2)).toBeTypeOf("function");
    expect(limiter.acquire("user:a", 2)).toBeNull();
    expect(limiter.openCount("user:a")).toBe(2);
  });

  it("counts every key on its own", () => {
    const limiter = createStreamLimiter();
    limiter.acquire("user:a", 1);
    expect(limiter.acquire("user:a", 1)).toBeNull();
    expect(limiter.acquire("user:b", 1)).toBeTypeOf("function");
  });

  it("frees a slot on release, and only once however often release is called", () => {
    const limiter = createStreamLimiter();
    const first = limiter.acquire("user:a", 2);
    limiter.acquire("user:a", 2);
    first?.();
    first?.();
    expect(limiter.openCount("user:a")).toBe(1);
    expect(limiter.acquire("user:a", 2)).toBeTypeOf("function");
    expect(limiter.acquire("user:a", 2)).toBeNull();
  });

  it("forgets a key with no open streams, so the map does not grow", () => {
    const limiter = createStreamLimiter();
    const releases = ["a", "b", "c"].map((key) => limiter.acquire(key, 1));
    expect(limiter.keyCount()).toBe(3);
    for (const release of releases) release?.();
    expect(limiter.keyCount()).toBe(0);
  });
});
