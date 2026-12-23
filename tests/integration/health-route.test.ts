import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dynamic, GET } from "@/app/health/route";
import { GET as LIVE } from "@/app/health/live/route";
import { isProtectedPath } from "@/proxy";
import { createHealthHandler } from "@/server/health/handler";

const request = () => new Request("http://localhost/health");
const SECRETIVE = "connect ECONNREFUSED postgresql://app:pw@db.internal:5432/prod";
const never = () => new Promise<void>(() => {});

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

async function expectUnavailable(response: Response): Promise<void> {
  expect(response.status).toBe(503);
  expect(response.headers.get("cache-control")).toBe("no-store");
  // The whole body: anything extra (error text, host, version) fails here.
  expect(await response.json()).toEqual({ status: "unavailable", checks: { database: "fail" }, timestamp: expect.any(String) });
}

describe("GET /health", () => {
  it("answers 200 with a working database, uncached", async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(body).toEqual({ status: "ok", checks: { database: "ok" }, timestamp: expect.any(String) });
    expect(new Date(body.timestamp).toISOString()).toBe(body.timestamp);
    expect(dynamic).toBe("force-dynamic");
    expect(isProtectedPath("/health")).toBe(false);
  });

  it("answers 503 without leaking when the check fails, and logs it redacted", async () => {
    const handler = createHealthHandler({ checkDatabase: () => Promise.reject(new Error(SECRETIVE)) });
    await expectUnavailable(await handler(request()));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).toContain("ECONNREFUSED");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("db.internal");
  });

  it("answers 503 when the check throws synchronously", async () => {
    await expectUnavailable(await createHealthHandler({ checkDatabase: () => { throw new Error(SECRETIVE); } })(request()));
  });

  it("answers 503 when the check does not finish in time", async () => {
    const started = Date.now();
    await expectUnavailable(await createHealthHandler({ checkDatabase: never, timeoutMs: 30 })(request()));
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("never has more than one query running, however many probes hang", async () => {
    let settle = () => {};
    const checkDatabase = vi.fn(() => new Promise<void>((resolve) => (settle = resolve)));
    const handler = createHealthHandler({ checkDatabase, timeoutMs: 20 });
    await Promise.all([handler(request()), handler(request())]);
    await handler(request());
    expect(checkDatabase).toHaveBeenCalledTimes(1);
    settle();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await handler(request());
    expect(checkDatabase).toHaveBeenCalledTimes(2);
  });

  it("logs changes of state, and only one line per interval while failing", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    let down = true;
    const checkDatabase = () => (down ? Promise.reject(new Error("down")) : Promise.resolve());
    const handler = createHealthHandler({ checkDatabase, logIntervalMs: 100 });
    for (let i = 0; i < 5; i++) await handler(request());
    expect(warn).toHaveBeenCalledTimes(1);
    await new Promise((resolve) => setTimeout(resolve, 120));
    await handler(request());
    expect(String(warn.mock.calls[1]?.[0])).toContain("still failing");
    down = false;
    await handler(request());
    await handler(request());
    expect(info).toHaveBeenCalledTimes(1);
    expect(String(info.mock.calls[0]?.[0])).toContain("recovered");
  });

  it("recovers as soon as the database answers again", async () => {
    const checkDatabase = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error("down")).mockResolvedValue();
    const handler = createHealthHandler({ checkDatabase });
    expect((await handler(request())).status).toBe(503);
    expect((await handler(request())).status).toBe(200);
  });
});

describe("GET /health/live", () => {
  it("answers 200 without any check", async () => {
    const response = LIVE();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ status: "ok", timestamp: expect.any(String) });
  });
});
