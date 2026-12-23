import * as crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deriveTeamWebhookSecret } from "@/lib/webhook-secret";
import { signUnsubscribeToken } from "@/server/email/unsubscribe-token";
import { addressSubject } from "@/server/rate-limit/client-subject";

vi.mock("node:crypto", async (original) => {
  const actual = await original<typeof import("node:crypto")>();
  return { ...actual, hkdfSync: vi.fn(actual.hkdfSync) };
});

// Fake secrets for tests only; never real values.
const SECRET = "unit-test-secret-not-real-0000";
const TEAM = "cm5abc123def456";

beforeEach(() => void vi.mocked(crypto.hkdfSync).mockClear());
afterEach(() => vi.unstubAllEnvs());

describe("deriveTeamWebhookSecret", () => {
  it("gives the same 32 bytes, as hex, every time", () => {
    const secret = deriveTeamWebhookSecret(SECRET, TEAM);
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    expect(deriveTeamWebhookSecret(SECRET, TEAM)).toBe(secret);
  });

  it("never changes for the same input: a new value would break every installed webhook", () => {
    // HKDF-SHA-256 written out (RFC 5869), so a change of label, salt or encoding fails here.
    const prk = crypto.createHmac("sha256", Buffer.alloc(32)).update(SECRET).digest();
    const expected = crypto.createHmac("sha256", prk).update(`shipweekend/webhook/team/v1:${TEAM}\x01`).digest("hex");
    expect(deriveTeamWebhookSecret(SECRET, TEAM)).toBe(expected);
  });

  it("differs per team and per app secret, and is not the app secret", () => {
    const secret = deriveTeamWebhookSecret(SECRET, TEAM);
    expect(deriveTeamWebhookSecret(SECRET, "cm5other")).not.toBe(secret);
    expect(deriveTeamWebhookSecret("another-secret-not-real-0000", TEAM)).not.toBe(secret);
    expect(secret).not.toContain(SECRET);
  });

  it("gives look-alike ids different secrets", () => {
    const ids = ["a", "A", "aa", "a-", "a_", "-a", "1", "11", "v1", "v1a", "team", "a".repeat(63), "a".repeat(64)];
    expect(new Set(ids.map((id) => deriveTeamWebhookSecret(SECRET, id))).size).toBe(ids.length);
  });

  it.each(["", "a:b", "a/b", "a b", "a\0", "é", "a\n", "a".repeat(65)])("refuses %j, which no team can have", (id) => {
    expect(() => deriveTeamWebhookSecret(SECRET, id)).toThrow(RangeError);
  });

  it("never shares a key with unsubscribe links or rate-limit addresses, even from the same secret", () => {
    vi.stubEnv("AUTH_SECRET", SECRET);
    signUnsubscribeToken(TEAM, SECRET);
    addressSubject(TEAM);
    deriveTeamWebhookSecret(SECRET, TEAM);

    const { calls, results } = vi.mocked(crypto.hkdfSync).mock;
    expect(calls).toHaveLength(3);
    expect(new Set(calls.map(([, secret]) => secret))).toEqual(new Set([SECRET]));
    expect(new Set(calls.map(([, , , info]) => String(info))).size).toBe(3);
    expect(new Set(results.map(({ value }) => Buffer.from(value as ArrayBuffer).toString("hex"))).size).toBe(3);
  });
});
