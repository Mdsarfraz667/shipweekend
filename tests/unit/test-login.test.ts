import { describe, expect, it } from "vitest";
import { testGateColumns, testLoginSchema } from "@/server/auth/test-login";

describe("testLoginSchema", () => {
  it.each(["ab", "octo-cat", "A1", "a".repeat(39)])("accepts %s", (username) => {
    expect(testLoginSchema.safeParse({ username, gate: "PASSED" }).success).toBe(true);
  });
  it.each(["a", "a".repeat(40), "-octo", "octo-", "oc--to", "octo_cat", "octo cat", "<script>"])(
    "rejects %s",
    (username) => {
      expect(testLoginSchema.safeParse({ username, gate: "PASSED" }).success).toBe(false);
    },
  );
  it("rejects an unknown gate choice", () => {
    expect(testLoginSchema.safeParse({ username: "octo", gate: "ERROR" }).success).toBe(false);
  });
});

describe("testGateColumns", () => {
  const now = new Date("2026-01-07T12:00:00Z");
  it("PASSED meets every threshold and is fresh", () => {
    const g = testGateColumns("PASSED", now);
    expect(g.gateStatus).toBe("PASSED");
    expect(g.gateMergedPrs).toBeGreaterThanOrEqual(20);
    expect(g.gateContributions).toBeGreaterThanOrEqual(200);
    expect(g.gateCheckedAt).toEqual(now);
  });
  it("FAILED is below thresholds, UNCHECKED is empty", () => {
    expect(testGateColumns("FAILED", now)).toMatchObject({ gateStatus: "FAILED", gateMergedPrs: 5, gateContributions: 40 });
    expect(testGateColumns("UNCHECKED", now)).toMatchObject({ gateStatus: "UNCHECKED", gateCheckedAt: null });
  });
});
