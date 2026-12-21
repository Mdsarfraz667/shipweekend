import { beforeEach, describe, expect, it } from "vitest";
import { GATE_THRESHOLDS } from "@/config/gate";
import { addUtcDays } from "@/lib/dates";
import { requireEligibleDeveloper } from "@/server/gate/require";
import { resetDb } from "../setup/reset-db";
import { TEST_NOW, createUser, testDeps } from "../factories";

beforeEach(resetDb);

const HOUR = 60 * 60 * 1000;

describe("requireEligibleDeveloper (foundation version)", () => {
  it("passes a fresh PASSED result", async () => {
    const user = await createUser({ gate: "PASSED" });
    expect(await requireEligibleDeveloper(user.id, testDeps())).toEqual({ ok: true, data: undefined });
  });

  it("still passes just inside the cache window", async () => {
    const user = await createUser({ gate: "PASSED" });
    const now = new Date(TEST_NOW.getTime() + GATE_THRESHOLDS.cacheHours * HOUR - 1000);
    expect((await requireEligibleDeveloper(user.id, testDeps({ now }))).ok).toBe(true);
  });

  it("FAILED → GATE_FAILED", async () => {
    const user = await createUser({ gate: "FAILED" });
    const result = await requireEligibleDeveloper(user.id, testDeps());
    expect(result).toMatchObject({ ok: false, error: { code: "GATE_FAILED" } });
  });

  it.each(["UNCHECKED", "ERROR"] as const)("%s → GATE_ERROR", async (gate) => {
    const user = await createUser({ gate });
    const result = await requireEligibleDeveloper(user.id, testDeps());
    expect(result).toMatchObject({ ok: false, error: { code: "GATE_ERROR" } });
  });

  it("stale PASSED (older than cacheHours) → GATE_ERROR", async () => {
    const user = await createUser({ gate: "PASSED" });
    const now = addUtcDays(TEST_NOW, 1);
    const result = await requireEligibleDeveloper(user.id, testDeps({ now }));
    expect(result).toMatchObject({ ok: false, error: { code: "GATE_ERROR" } });
  });

  it("unknown user → UNAUTHENTICATED", async () => {
    const result = await requireEligibleDeveloper("missing", testDeps());
    expect(result).toMatchObject({ ok: false, error: { code: "UNAUTHENTICATED" } });
  });
});
