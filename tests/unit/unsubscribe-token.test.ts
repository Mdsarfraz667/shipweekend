import * as crypto from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { signUnsubscribeToken, verifyUnsubscribeToken } from "@/server/email/unsubscribe-token";

vi.mock("node:crypto", async (original) => {
  const actual = await original<typeof import("node:crypto")>();
  return { ...actual, timingSafeEqual: vi.fn(actual.timingSafeEqual) };
});

const SECRET = "unit-test-secret-not-real";
const USER = "cm5abc123def456";

afterEach(() => vi.mocked(crypto.timingSafeEqual).mockClear());

describe("unsubscribe token", () => {
  it("round-trips the user id and is stable (it never expires)", () => {
    const token = signUnsubscribeToken(USER, SECRET);
    expect(verifyUnsubscribeToken(token, SECRET)).toBe(USER);
    expect(signUnsubscribeToken(USER, SECRET)).toBe(token);
    expect(encodeURIComponent(token)).toBe(token);
  });

  it("refuses a tampered signature of the right length, comparing in constant time", () => {
    const token = signUnsubscribeToken(USER, SECRET);
    const at = token.indexOf(".") + 1;
    const tampered = `${token.slice(0, at)}${token[at] === "A" ? "B" : "A"}${token.slice(at + 1)}`;
    expect(verifyUnsubscribeToken(tampered, SECRET)).toBeNull();
    expect(crypto.timingSafeEqual).toHaveBeenCalledTimes(1);
  });

  it("refuses another user's id with this user's signature", () => {
    const signature = signUnsubscribeToken(USER, SECRET).split(".")[1];
    expect(verifyUnsubscribeToken(`cm5other.${signature}`, SECRET)).toBeNull();
  });

  it("refuses a token signed with another secret, or a plain HMAC with the raw secret", () => {
    expect(verifyUnsubscribeToken(signUnsubscribeToken(USER, "another-secret"), SECRET)).toBeNull();
    const plain = crypto.createHmac("sha256", SECRET).update(USER).digest("base64url");
    expect(verifyUnsubscribeToken(`${USER}.${plain}`, SECRET)).toBeNull();
  });

  it.each([undefined, null, 7, ["a", "b"], "", USER, `${USER}.`, ".abc", `${USER}.short`, "x".repeat(5000)])(
    "refuses malformed input %#",
    (value) => {
      expect(verifyUnsubscribeToken(value, SECRET)).toBeNull();
    },
  );
});
