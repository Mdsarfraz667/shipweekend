import { beforeEach, describe, expect, it } from "vitest";
import { GATE_THRESHOLDS } from "@/config/gate";
import { addUtcDays } from "@/lib/dates";
import { db } from "@/server/db";
import { checkGateAfterSignIn } from "@/server/gate/after-sign-in";
import { checkGate, getGateView } from "@/server/gate/check";
import { cooldownRemainingSeconds, recheckGateForUser } from "@/server/gate/recheck";
import { createMockGithubClient } from "@/server/github/mock-client";
import { resetDb } from "../setup/reset-db";
import { TEST_NOW, createUser, fakeGithub, fakeGithubStats, testDeps } from "../factories";

beforeEach(resetDb);

const HOUR = 60 * 60 * 1000;
const SECOND = 1000;
const at = (ms: number) => new Date(TEST_NOW.getTime() + ms);
const gateRow = (id: string) =>
  db.user.findUniqueOrThrow({
    where: { id },
    select: {
      gateStatus: true,
      githubCreatedAt: true,
      gateMergedPrs: true,
      gateContributions: true,
      gateCheckedAt: true,
      gateError: true,
    },
  });

describe("checkGate", () => {
  it("stores numbers, result and check time for an unchecked user", async () => {
    const user = await createUser({ gate: "UNCHECKED" });
    const stats = fakeGithubStats({ mergedPrs: 25, contributions: 300 });
    const github = fakeGithub({ ok: true, stats });

    const result = await checkGate(user.id, testDeps({ github }));

    expect(github.calls).toEqual([user.id]);
    expect(result).toMatchObject({ ok: true, data: { status: "PASSED", fromCache: false, error: null } });
    expect(await gateRow(user.id)).toEqual({
      gateStatus: "PASSED",
      githubCreatedAt: stats.createdAt,
      gateMergedPrs: 25,
      gateContributions: 300,
      gateCheckedAt: TEST_NOW,
      gateError: null,
    });
  });

  it("stores FAILED with the per-check gaps", async () => {
    const user = await createUser({ gate: "UNCHECKED" });
    const github = fakeGithub({ ok: true, stats: fakeGithubStats({ mergedPrs: 12 }) });

    const result = await checkGate(user.id, testDeps({ github }));

    expect(result.ok && result.data.status).toBe("FAILED");
    const prs = result.ok ? result.data.checks?.find((c) => c.key === "mergedPrs") : undefined;
    expect(prs).toMatchObject({ actual: 12, required: 20, gap: 8, passed: false });
    expect((await gateRow(user.id)).gateStatus).toBe("FAILED");
  });

  it("reuses a cached result inside 24 h without calling GitHub", async () => {
    const user = await createUser({ gate: "FAILED" });
    const github = fakeGithub();

    const result = await checkGate(user.id, testDeps({ github, now: at(GATE_THRESHOLDS.cacheHours * HOUR - SECOND) }));

    expect(github.calls).toHaveLength(0);
    expect(result).toMatchObject({ ok: true, data: { status: "FAILED", fromCache: true } });
  });

  it("refreshes after 24 h (GitHub called once)", async () => {
    const user = await createUser({ gate: "FAILED" });
    const github = fakeGithub();
    const now = at(GATE_THRESHOLDS.cacheHours * HOUR);

    const result = await checkGate(user.id, testDeps({ github, now }));

    expect(github.calls).toHaveLength(1);
    expect(result).toMatchObject({ ok: true, data: { status: "PASSED", fromCache: false } });
    expect((await gateRow(user.id)).gateCheckedAt).toEqual(now);
  });

  it("force ignores a fresh cache", async () => {
    const user = await createUser({ gate: "PASSED" });
    const github = fakeGithub({ ok: true, stats: fakeGithubStats({ contributions: 10 }) });

    const result = await checkGate(user.id, testDeps({ github }), { force: true });

    expect(github.calls).toHaveLength(1);
    expect(result.ok && result.data.status).toBe("FAILED");
  });

  it("API error → ERROR with the reason; previously stored numbers are kept", async () => {
    const user = await createUser({ gate: "FAILED" });
    const before = await gateRow(user.id);
    const github = fakeGithub({ ok: false, reason: "GitHub returned HTTP 502." });
    const now = addUtcDays(TEST_NOW, 2);

    const result = await checkGate(user.id, testDeps({ github, now }));

    expect(result).toMatchObject({ ok: true, data: { status: "ERROR", error: "GitHub returned HTTP 502." } });
    const after = await gateRow(user.id);
    expect(after).toEqual({ ...before, gateStatus: "ERROR", gateError: "GitHub returned HTTP 502.", gateCheckedAt: now });
  });

  it("an error after a previous PASSED becomes ERROR, never FAILED", async () => {
    const user = await createUser({ gate: "PASSED" });
    const github = fakeGithub({ ok: false, reason: "GitHub rate limit reached; try again later." });

    const result = await checkGate(user.id, testDeps({ github }), { force: true });

    expect(result.ok && result.data.status).toBe("ERROR");
    const row = await gateRow(user.id);
    expect(row.gateStatus).toBe("ERROR");
    expect(row.gateMergedPrs).toBe(42);
  });

  it("a client that throws is treated as an error, not a crash", async () => {
    const user = await createUser({ gate: "UNCHECKED" });
    const github = {
      fetchStats: async () => {
        throw new Error("boom");
      },
    };
    const result = await checkGate(user.id, testDeps({ github }));
    expect(result.ok && result.data.status).toBe("ERROR");
  });

  it("a successful check after ERROR clears the error", async () => {
    const user = await createUser({ gate: "ERROR" });
    const now = at(GATE_THRESHOLDS.recheckCooldownSeconds * SECOND);
    const result = await checkGate(user.id, testDeps({ github: fakeGithub(), now }));
    expect(result.ok && result.data.status).toBe("PASSED");
    expect((await gateRow(user.id)).gateError).toBeNull();
  });

  it("unknown user → UNAUTHENTICATED", async () => {
    const result = await checkGate("missing", testDeps());
    expect(result).toMatchObject({ ok: false, error: { code: "UNAUTHENTICATED" } });
  });
});

describe("getGateView (panel read, never calls GitHub)", () => {
  it("returns stored status and checks", async () => {
    const user = await createUser({ gate: "FAILED" });
    const view = await getGateView(user.id, TEST_NOW);
    expect(view?.status).toBe("FAILED");
    expect(view?.checks?.map((c) => c.gap)).toEqual([165, 15, 160]);
  });

  it("has no checks for an unchecked user and null for an unknown user", async () => {
    const user = await createUser({ gate: "UNCHECKED" });
    expect((await getGateView(user.id, TEST_NOW))?.checks).toBeNull();
    expect(await getGateView("missing", TEST_NOW)).toBeNull();
  });
});

describe("recheckGateForUser (60 s cooldown)", () => {
  it("rejects a second call inside 60 s with RATE_LIMITED and does not call GitHub", async () => {
    const user = await createUser({ gate: "UNCHECKED" });
    const github = fakeGithub();

    const first = await recheckGateForUser(user.id, testDeps({ github }));
    const second = await recheckGateForUser(user.id, testDeps({ github, now: at(59 * SECOND) }));

    expect(first.ok).toBe(true);
    expect(second).toMatchObject({ ok: false, error: { code: "RATE_LIMITED" }, retryAfterSeconds: 1 });
    expect(second.ok ? "" : second.error.message).toMatch(/check again in 1 second\b/);
    expect(github.calls).toHaveLength(1);
  });

  it("allows a forced check once 60 s have passed", async () => {
    const user = await createUser({ gate: "PASSED" });
    const github = fakeGithub();

    const blocked = await recheckGateForUser(user.id, testDeps({ github, now: at(10 * SECOND) }));
    const allowed = await recheckGateForUser(user.id, testDeps({ github, now: at(60 * SECOND) }));

    expect(blocked).toMatchObject({ ok: false, retryAfterSeconds: 50 });
    expect(allowed).toMatchObject({ ok: true, data: { status: "PASSED", fromCache: false } });
    expect(github.calls).toHaveLength(1);
  });

  it("counts a failed attempt toward the cooldown", async () => {
    const user = await createUser({ gate: "UNCHECKED" });
    const github = fakeGithub({ ok: false, reason: "GitHub did not answer in time." });

    await recheckGateForUser(user.id, testDeps({ github }));
    const again = await recheckGateForUser(user.id, testDeps({ github, now: at(5 * SECOND) }));

    expect(again).toMatchObject({ ok: false, error: { code: "RATE_LIMITED" } });
    expect(github.calls).toHaveLength(1);
  });

  it("unknown user → UNAUTHENTICATED", async () => {
    expect(await recheckGateForUser("missing", testDeps())).toMatchObject({
      ok: false,
      error: { code: "UNAUTHENTICATED" },
    });
  });

  it("cooldownRemainingSeconds rounds up and is 0 without a previous check", () => {
    expect(cooldownRemainingSeconds(null, TEST_NOW)).toBe(0);
    expect(cooldownRemainingSeconds(TEST_NOW, at(500))).toBe(60);
    expect(cooldownRemainingSeconds(TEST_NOW, at(60 * SECOND))).toBe(0);
  });
});

describe("checkGateAfterSignIn", () => {
  it("runs a forced check and stores the result", async () => {
    const user = await createUser({ gate: "UNCHECKED" });
    await checkGateAfterSignIn(user.id, testDeps());
    expect((await gateRow(user.id)).gateStatus).toBe("PASSED");
  });

  it("never throws, even for an unknown user or a throwing client", async () => {
    const github = {
      fetchStats: async () => {
        throw new Error("boom");
      },
    };
    await expect(checkGateAfterSignIn("missing", testDeps({ github }))).resolves.toBeUndefined();
  });
});

describe("mock GitHub client (GITHUB_API_MODE=mock)", () => {
  const mock = createMockGithubClient({ now: () => TEST_NOW });

  it("returns the stored numbers so a failing test user keeps failing", async () => {
    const user = await createUser({ gate: "FAILED" });
    const result = await mock.fetchStats(user.id);
    expect(result).toMatchObject({ ok: true, stats: { mergedPrs: 5, contributions: 40 } });
  });

  it("falls back to passing numbers when nothing is stored", async () => {
    const user = await createUser({ gate: "UNCHECKED" });
    const result = await checkGate(user.id, testDeps({ github: mock }));
    expect(result.ok && result.data.status).toBe("PASSED");
  });

  it("simulates an outage for usernames starting with gh-error", async () => {
    const user = await createUser({ gate: "PASSED", username: "gh-error-alice" });
    expect(await mock.fetchStats(user.id)).toMatchObject({ ok: false });
  });

  it("fails for an unknown user", async () => {
    expect(await mock.fetchStats("missing")).toMatchObject({ ok: false });
  });
});
