import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/webhooks/github/route";
import { RATE_LIMITS } from "@/config/rate-limits";
import { signGithubPayload } from "@/lib/github-webhook";
import * as readBody from "@/lib/read-body";
import { rateLimitKey } from "@/lib/rate-limit";
import { db } from "@/server/db";
import { addressSubject } from "@/server/rate-limit/client-subject";
import { resetDb } from "../setup/reset-db";

const SECRET = "integration-secret-not-real-0000";
const FLOODER = "203.0.113.7";
const GITHUB = "140.82.115.10";
const BODY = JSON.stringify({ zen: "x" });

function delivery(ip: string, signature = signGithubPayload(BODY, SECRET)): Request {
  return new Request("http://localhost/api/webhooks/github", {
    method: "POST",
    body: BODY,
    headers: {
      "x-forwarded-for": ip,
      "x-github-event": "issues",
      "x-github-delivery": randomUUID(),
      "x-hub-signature-256": signature,
    },
  });
}

/** Fills the window for `ip` without sending hundreds of requests. */
async function useUpBudget(ip: string): Promise<void> {
  const { webhook } = RATE_LIMITS;
  await db.rateLimit.create({
    data: { key: rateLimitKey(webhook, addressSubject(ip)), count: webhook.limit, expiresAt: new Date(Date.now() + webhook.windowSeconds * 1000) },
  });
}

describe("POST /api/webhooks/github rate limit", () => {
  beforeEach(async () => {
    await resetDb();
    vi.stubEnv("GITHUB_WEBHOOK_SECRET", SECRET);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("allows exactly the limit from one address, then answers 429 with Retry-After", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < RATE_LIMITS.webhook.limit; i++) statuses.push((await POST(delivery(FLOODER))).status);
    expect(new Set(statuses)).toEqual(new Set([204]));

    const refused = await POST(delivery(FLOODER));

    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(Number(refused.headers.get("retry-after"))).toBeLessThanOrEqual(RATE_LIMITS.webhook.windowSeconds);
  });

  it("runs before the body is read and the signature is checked", async () => {
    await useUpBudget(FLOODER);
    const read = vi.spyOn(readBody, "readBodyCapped");

    // A bad signature would be 401 if the signature were checked first.
    const refused = await POST(delivery(FLOODER, "sha256=bad"));

    expect(refused.status).toBe(429);
    expect(read).not.toHaveBeenCalled();
  });

  it("a flood from one address does not block GitHub's deliveries", async () => {
    await useUpBudget(FLOODER);
    expect((await POST(delivery(FLOODER))).status).toBe(429);
    expect((await POST(delivery(GITHUB))).status).toBe(204);
  });

  it("an address the client wrote itself does not give it a new budget", async () => {
    await useUpBudget(FLOODER);
    expect((await POST(delivery(`${randomUUID()}, 9.9.9.9, ${FLOODER}`))).status).toBe(429);
  });

  it("logs one line for many refusals, with the rule and without the address", async () => {
    await useUpBudget(FLOODER);
    await useUpBudget("203.0.113.8");
    vi.stubEnv("NODE_ENV", "production");

    for (let i = 0; i < 5; i++) for (const ip of [FLOODER, "203.0.113.8"]) expect((await POST(delivery(ip))).status).toBe(429);

    const lines = vi.mocked(console.warn).mock.calls.map(([line]) => String(line));
    expect(lines.map((line) => JSON.parse(line))).toMatchObject([
      { scope: "rate-limit", message: "refusing calls", fields: { rule: "webhook", limit: RATE_LIMITS.webhook.limit } },
    ]);
    expect(lines.join()).not.toContain("203.0.113");
  });

  it("stores no address", async () => {
    await POST(delivery(FLOODER));
    const [row] = await db.rateLimit.findMany();
    expect(row?.key).toMatch(/^webhook:[0-9a-f]{32}$/);
  });

  it("runs before the check for a missing secret, which logs a line per request", async () => {
    vi.stubEnv("GITHUB_WEBHOOK_SECRET", "");
    await useUpBudget(FLOODER);
    expect((await POST(delivery(FLOODER))).status).toBe(429);
    expect((await POST(delivery(GITHUB))).status).toBe(503);
  });

  it("still checks the signature when the limiter is broken", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await db.$executeRaw`ALTER TABLE "RateLimit" RENAME TO "RateLimitGone"`;
    try {
      expect((await POST(delivery(GITHUB))).status).toBe(204);
      expect((await POST(delivery(GITHUB, "sha256=bad"))).status).toBe(401);
    } finally {
      await db.$executeRaw`ALTER TABLE "RateLimitGone" RENAME TO "RateLimit"`;
    }
  });
});
