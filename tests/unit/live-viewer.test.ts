import { encode } from "next-auth/jwt";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIVE_CLIENT_TIMING, LIVE_OPEN_STREAM_CAPS, LIVE_STREAM_LIMITS } from "@/config/live";
import { maxDuration } from "@/app/api/teams/[id]/live/route";
import { liveViewerSlot } from "@/server/live/viewer";

const SECRET = "unit-test-placeholder-secret-value";
const COOKIE = "authjs.session-token";

beforeEach(() => vi.stubEnv("AUTH_SECRET", SECRET));
afterEach(() => vi.unstubAllEnvs());

const request = (headers: Record<string, string>) => new Request("http://localhost/api/teams/t1/live", { headers });
const sessionCookie = async (name: string, secret = SECRET) =>
  `${name}=${await encode({ token: { sub: "user-1" }, secret, salt: name })}`;

describe("liveViewerSlot", () => {
  it.each([COOKIE, `__Secure-${COOKIE}`])("keys a signed-in viewer by user id, whatever the address (%s)", async (name) => {
    const slot = await liveViewerSlot(request({ cookie: await sessionCookie(name), "x-forwarded-for": "203.0.113.9" }));
    expect(slot).toEqual({ kind: "user", key: "user:user-1", max: LIVE_OPEN_STREAM_CAPS.perUser });
  });

  it("does not believe a session cookie signed with another secret", async () => {
    const cookie = await sessionCookie(COOKIE, "some-other-secret-value-entirely");
    const slot = await liveViewerSlot(request({ cookie, "x-forwarded-for": "203.0.113.9" }));
    expect(slot).toEqual({ kind: "address", key: "address:203.0.113.9", max: LIVE_OPEN_STREAM_CAPS.perAddress });
  });

  it("keys a signed-out viewer by the LAST forwarded address (the one the nearest proxy added)", async () => {
    const slot = await liveViewerSlot(request({ "x-forwarded-for": "1.2.3.4, 203.0.113.9" }));
    expect(slot.key).toBe("address:203.0.113.9");
  });

  it.each([
    ["2001:db8:1:2:3:4:5:6", "2001:db8:1:2::/64"],
    ["2001:DB8:0001:2::9", "2001:db8:1:2::/64"],
    ["2001:db8::1", "2001:db8:0:0::/64"],
    ["::ffff:203.0.113.9", "203.0.113.9"],
    ["not-an-address:1", "unknown"],
  ])("keys IPv6 by its /64 network, which one client can use freely (%s)", async (address, key) => {
    expect((await liveViewerSlot(request({ "x-forwarded-for": address }))).key).toBe(`address:${key}`);
  });

  it("follows TRUSTED_PROXY_HOPS, like every other limit per address", async () => {
    vi.stubEnv("TRUSTED_PROXY_HOPS", "2");
    const slot = await liveViewerSlot(request({ "x-forwarded-for": "1.2.3.4, 203.0.113.9, 10.0.0.5" }));
    expect(slot.key).toBe("address:203.0.113.9");
  });

  it("puts viewers without any address under one shared key", async () => {
    expect((await liveViewerSlot(request({}))).key).toBe("address:unknown");
  });
});

describe("live limits fit together", () => {
  it("ends a stream before the 60 seconds many hosts allow, and before the route's own maxDuration", () => {
    expect(LIVE_STREAM_LIMITS.maxDurationMs).toBeLessThan(60_000);
    expect(LIVE_STREAM_LIMITS.maxDurationMs).toBeLessThan(maxDuration * 1000);
  });

  it("does not take a stream that ran its full life for a short-lived or a dead one", () => {
    expect(LIVE_CLIENT_TIMING.healthyStreamMs).toBeLessThan(LIVE_STREAM_LIMITS.maxDurationMs);
    expect(LIVE_CLIENT_TIMING.streamDeadlineMs).toBeGreaterThan(LIVE_STREAM_LIMITS.maxDurationMs);
  });
});
