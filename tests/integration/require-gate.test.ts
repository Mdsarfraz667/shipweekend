import { beforeEach, describe, expect, it } from "vitest";
import { GATE_THRESHOLDS } from "@/config/gate";
import { RATE_LIMITS } from "@/config/rate-limits";
import { addUtcDays } from "@/lib/dates";
import { db } from "@/server/db";
import { requireEligibleDeveloper } from "@/server/gate/require";
import { resetDb } from "../setup/reset-db";
import { TEST_NOW, createUser, fakeGithub, fakeGithubStats, testDeps } from "../factories";

beforeEach(resetDb);

const HOUR = 60 * 60 * 1000;
const failingStats = fakeGithubStats({ mergedPrs: 3 });
const apiError = { ok: false, reason: "GitHub returned HTTP 503." } as const;

const afterMinutes = (minutes: number) => new Date(TEST_NOW.getTime() + minutes * 60_000);

describe("requireEligibleDeveloper", () => {
  it("allows a fresh PASSED user without calling GitHub", async () => {
    const user = await createUser({ gate: "PASSED" });
    const github = fakeGithub();
    expect(await requireEligibleDeveloper(user.id, testDeps({ github }))).toEqual({ ok: true, data: undefined });
    expect(github.calls).toHaveLength(0);
  });

  it("still uses the stored PASSED just inside the cache window", async () => {
    const user = await createUser({ gate: "PASSED" });
    const github = fakeGithub({ ok: true, stats: failingStats });
    const now = new Date(TEST_NOW.getTime() + GATE_THRESHOLDS.cacheHours * HOUR - 1000);
    expect((await requireEligibleDeveloper(user.id, testDeps({ github, now }))).ok).toBe(true);
    expect(github.calls).toHaveLength(0);
  });

  it("blocks a fresh FAILED user with GATE_FAILED without calling GitHub", async () => {
    const user = await createUser({ gate: "FAILED" });
    const github = fakeGithub();
    const result = await requireEligibleDeveloper(user.id, testDeps({ github }));
    expect(result).toMatchObject({ ok: false, error: { code: "GATE_FAILED" } });
    expect(github.calls).toHaveLength(0);
  });

  it("UNCHECKED → checks once, then allows a passing user", async () => {
    const user = await createUser({ gate: "UNCHECKED" });
    const github = fakeGithub();
    expect((await requireEligibleDeveloper(user.id, testDeps({ github }))).ok).toBe(true);
    expect(github.calls).toEqual([user.id]);
  });

  it("UNCHECKED → checks once, then blocks a failing user with GATE_FAILED", async () => {
    const user = await createUser({ gate: "UNCHECKED" });
    const github = fakeGithub({ ok: true, stats: failingStats });
    const result = await requireEligibleDeveloper(user.id, testDeps({ github }));
    expect(result).toMatchObject({ ok: false, error: { code: "GATE_FAILED" } });
    expect(github.calls).toHaveLength(1);
  });

  it("stale PASSED → re-checks; a now-failing account is blocked", async () => {
    const user = await createUser({ gate: "PASSED" });
    const github = fakeGithub({ ok: true, stats: failingStats });
    const result = await requireEligibleDeveloper(user.id, testDeps({ github, now: addUtcDays(TEST_NOW, 1) }));
    expect(result).toMatchObject({ ok: false, error: { code: "GATE_FAILED" } });
    expect(github.calls).toHaveLength(1);
  });

  it("stale FAILED → re-checks; a now-passing account is allowed", async () => {
    const user = await createUser({ gate: "FAILED" });
    const github = fakeGithub();
    const result = await requireEligibleDeveloper(user.id, testDeps({ github, now: addUtcDays(TEST_NOW, 1) }));
    expect(result.ok).toBe(true);
  });

  it("ERROR older than the cooldown → retries once; a passing account is allowed", async () => {
    const user = await createUser({ gate: "ERROR" });
    const github = fakeGithub();
    expect((await requireEligibleDeveloper(user.id, testDeps({ github, now: afterMinutes(1) }))).ok).toBe(true);
    expect(github.calls).toHaveLength(1);
  });

  it("API error → GATE_ERROR: neither passed nor failed, stored numbers kept", async () => {
    const user = await createUser({ gate: "PASSED" });
    const github = fakeGithub(apiError);
    const result = await requireEligibleDeveloper(user.id, testDeps({ github, now: addUtcDays(TEST_NOW, 1) }));

    expect(result).toMatchObject({ ok: false, error: { code: "GATE_ERROR" } });
    const row = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.gateStatus).toBe("ERROR");
    expect(row.gateError).toBe("GitHub returned HTTP 503.");
    expect(row.gateMergedPrs).toBe(42);
    expect(row.gateContributions).toBe(900);
  });

  it("an ERROR never lets a gated action through while GitHub keeps failing", async () => {
    const user = await createUser({ gate: "ERROR" });
    const github = fakeGithub(apiError);
    for (let i = 1; i <= 2; i += 1) {
      const result = await requireEligibleDeveloper(user.id, testDeps({ github, now: afterMinutes(i) }));
      expect(result).toMatchObject({ ok: false, error: { code: "GATE_ERROR" } });
    }
    expect(github.calls).toHaveLength(2);
  });

  it("reloading a page while GitHub keeps failing asks GitHub once a minute, and at most 10 times an hour", async () => {
    const user = await createUser({ gate: "UNCHECKED" });
    const github = fakeGithub(apiError);
    const load = (now: Date) => requireEligibleDeveloper(user.id, testDeps({ github, now }));

    for (let i = 0; i < 5; i += 1) expect(await load(TEST_NOW)).toMatchObject({ error: { code: "GATE_ERROR" } });
    expect(github.calls).toHaveLength(1);

    for (let i = 1; i < RATE_LIMITS.gateCheck.limit; i += 1) await load(afterMinutes(i));
    expect(await load(afterMinutes(30))).toMatchObject({ ok: false, error: { code: "RATE_LIMITED" } });
    expect(github.calls).toHaveLength(RATE_LIMITS.gateCheck.limit);
  });

  it("parallel page loads cannot all reach GitHub", async () => {
    const user = await createUser({ gate: "UNCHECKED" });
    const github = fakeGithub(apiError);
    await Promise.all(Array.from({ length: 40 }, () => requireEligibleDeveloper(user.id, testDeps({ github }))));
    expect(github.calls.length).toBeLessThanOrEqual(RATE_LIMITS.gateCheck.limit);
  });

  it("unknown user → UNAUTHENTICATED", async () => {
    const github = fakeGithub();
    const result = await requireEligibleDeveloper("missing", testDeps({ github }));
    expect(result).toMatchObject({ ok: false, error: { code: "UNAUTHENTICATED" } });
    expect(github.calls).toHaveLength(0);
  });
});
