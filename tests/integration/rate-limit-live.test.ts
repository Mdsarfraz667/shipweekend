import { encode } from "next-auth/jwt";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIVE_CLIENT_TIMING, LIVE_OPEN_STREAM_CAPS, LIVE_STREAM_LIMITS } from "@/config/live";
import { RATE_LIMITS } from "@/config/rate-limits";
import { db } from "@/server/db";
import { createTeamLiveHandler, createTeamVersionHandler } from "@/server/live/handler";
import { createStreamLimiter } from "@/server/live/stream-limiter";
import type { RateLimiter } from "@/server/rate-limit/limiter";
import { createMemoryRateLimiter } from "@/server/rate-limit/memory-limiter";
import { resetDb } from "../setup/reset-db";

// D-030: how often one viewer may open a live stream or poll.

const SECRET = "integration-test-placeholder-secret";
const COOKIE = "authjs.session-token";
const VERSION = "a".repeat(32);
const ctx = { params: Promise.resolve({ id: "t1" }) };

type Viewer = { userId?: string; address?: string; method?: string };

async function request({ userId, address = "203.0.113.1", method }: Viewer): Promise<Request> {
  const headers = new Headers({ "x-forwarded-for": address });
  if (userId) headers.set("cookie", `${COOKIE}=${await encode({ token: { sub: userId }, secret: SECRET, salt: COOKIE })}`);
  // Already gone, so an accepted stream closes at once and holds no slot.
  return new Request("http://localhost/api/teams/t1/live", { headers, method, signal: AbortSignal.abort() });
}

function setup(route: "stream" | "poll", rateLimiter?: RateLimiter, maxKeys?: number) {
  const create = () => rateLimiter ?? createMemoryRateLimiter(maxKeys);
  const rateLimiters = { user: create(), address: create() };
  const loadVersion = vi.fn(async () => VERSION);
  const limiter = createStreamLimiter();
  const acquire = vi.spyOn(limiter, "acquire");
  const handler =
    route === "stream"
      ? createTeamLiveHandler({ loadVersion, limiter, rateLimiters })
      : createTeamVersionHandler({ loadVersion, rateLimiters });
  const call = async (viewer: Viewer) => handler(await request(viewer), ctx);
  return { call, loadVersion, acquire };
}

beforeEach(async () => {
  vi.stubEnv("AUTH_SECRET", SECRET);
  await resetDb();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each([
  { route: "stream", rule: RATE_LIMITS.liveStreamUser, viewer: { userId: "ana" }, other: { userId: "ben" } },
  { route: "stream", rule: RATE_LIMITS.liveStreamAddress, viewer: { address: "203.0.113.5" }, other: { address: "203.0.113.6" } },
  { route: "poll", rule: RATE_LIMITS.livePollUser, viewer: { userId: "ana" }, other: { userId: "ben" } },
  { route: "poll", rule: RATE_LIMITS.livePollAddress, viewer: { address: "203.0.113.5" }, other: { address: "203.0.113.6" } },
] as const)("$route, $rule.name", ({ route, rule, viewer, other }) => {
  it("refuses the call after the limit with 429, without a query or a slot; another viewer is fine", async () => {
    const { call, loadVersion, acquire } = setup(route);
    for (let i = 0; i < rule.limit; i++) expect((await call(viewer)).status).toBe(200);
    loadVersion.mockClear();
    acquire.mockClear();

    const refused = await call(viewer);

    expect(refused.status).toBe(429);
    const retryAfter = Number(refused.headers.get("retry-after"));
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(rule.windowSeconds);
    expect(loadVersion).not.toHaveBeenCalled();
    expect(acquire).not.toHaveBeenCalled();
    expect((await call(other)).status).toBe(200);
  });
});

describe("live rate limits", () => {
  it("a HEAD request to the stream counts too, because it costs the same query", async () => {
    const { call, loadVersion } = setup("stream");
    for (let i = 0; i < RATE_LIMITS.liveStreamUser.limit; i++) await call({ userId: "ana", method: "HEAD" });
    loadVersion.mockClear();
    expect((await call({ userId: "ana", method: "HEAD" })).status).toBe(429);
    expect(loadVersion).not.toHaveBeenCalled();
  });

  it("many signed-out addresses cannot push out a signed-in user's counter", async () => {
    const { call } = setup("poll", undefined, 2);
    for (let i = 0; i < RATE_LIMITS.livePollUser.limit; i++) await call({ userId: "ana" });
    for (let i = 1; i <= 5; i++) await call({ address: `203.0.113.${i}` });
    expect((await call({ userId: "ana" })).status).toBe(429);
  });

  it("does not touch the RateLimit table", async () => {
    await setup("poll").call({ userId: "ana" });
    await setup("stream").call({ userId: "ana" });
    expect(await db.rateLimit.count()).toBe(0);
  });

  it.each(["stream", "poll"] as const)("%s: keeps working, and logs, when the limiter breaks", async (route) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { call } = setup(route, { limit: () => Promise.reject(new Error("broken")) });
    expect((await call({ userId: "ana" })).status).toBe(200);
    expect(log).toHaveBeenCalledOnce();
  });

  it("normal pages stay far below the limits", () => {
    const perMinute = (ms: number) => 60_000 / (ms * (1 - LIVE_CLIENT_TIMING.jitterRatio));
    const opens = perMinute(LIVE_STREAM_LIMITS.maxDurationMs + LIVE_CLIENT_TIMING.reconnectBaseMs);
    const polls = perMinute(LIVE_CLIENT_TIMING.pollIntervalMs);
    // Every stream a viewer may hold open, reconnecting as fast as the client ever does, four times over.
    expect(opens * LIVE_OPEN_STREAM_CAPS.perUser * 4).toBeLessThanOrEqual(RATE_LIMITS.liveStreamUser.limit);
    expect(opens * LIVE_OPEN_STREAM_CAPS.perAddress * 4).toBeLessThanOrEqual(RATE_LIMITS.liveStreamAddress.limit);
    // Eight visible polling windows of one user, forty behind one address.
    expect(polls * 8).toBeLessThanOrEqual(RATE_LIMITS.livePollUser.limit);
    expect(polls * 40).toBeLessThanOrEqual(RATE_LIMITS.livePollAddress.limit);
  });
});
