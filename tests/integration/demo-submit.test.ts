import { beforeEach, describe, expect, it } from "vitest";
import { DEMO_LIMITS } from "@/config/demos";
import { weekendEnd } from "@/lib/dates";
import { db } from "@/server/db";
import { submitDemo, type DemoInput } from "@/server/services/demos";
import { resetDb } from "../setup/reset-db";
import { TEST_NOW, addMember, createIdeaWithTeam, createUser, startTeam, testDeps } from "../factories";

beforeEach(resetDb);

const VALID = {
  liveUrl: "https://my-demo.example.com",
  repoUrl: "https://github.com/example/my-demo",
  description: "A weekend build that tracks who brought snacks.",
  screenshotUrl: "https://images.example.com/shot.png",
};

/** Owner + one slot member on a STARTED team (weekend = next Saturday after TEST_NOW). */
async function startedTeam() {
  const owner = await createUser();
  const member = await createUser();
  const outsider = await createUser();
  const { idea, roleSlots, team } = await createIdeaWithTeam({ ownerId: owner.id });
  await addMember({ teamId: team.id, userId: member.id, roleSlotId: roleSlots[0].id });
  await startTeam(team.id);
  return { owner, member, outsider, idea, team };
}

function input(teamId: string, overrides: Partial<DemoInput> = {}): DemoInput {
  return { teamId, ...VALID, ...overrides };
}

describe("submitDemo", () => {
  it("rejects a non-member with FORBIDDEN and writes nothing", async () => {
    const { outsider, team } = await startedTeam();
    const result = await submitDemo(outsider.id, input(team.id), testDeps());
    expect(result).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    expect(await db.demo.count()).toBe(0);
    expect(await db.team.findUniqueOrThrow({ where: { id: team.id } })).toMatchObject({ status: "STARTED", shippedAt: null });
  });

  it("rejects a member of a team that has not started (FORMING)", async () => {
    const owner = await createUser();
    const { team } = await createIdeaWithTeam({ ownerId: owner.id });
    const result = await submitDemo(owner.id, input(team.id), testDeps());
    expect(result).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
    expect(await db.demo.count()).toBe(0);
  });

  it("returns NOT_FOUND for an unknown team", async () => {
    const user = await createUser();
    const result = await submitDemo(user.id, input("no-such-team"), testDeps());
    expect(result).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
  });

  const badUrls: Array<[string, string]> = [
    ["http (not https)", "http://example.com"],
    ["javascript:", "javascript:alert(1)"],
    ["data:", "data:text/html,<script>alert(1)</script>"],
    ["garbage", "not a url"],
    ["missing host", "https://"],
    ["credentials in URL", "https://user:pass@example.com"],
    ["too long", `https://example.com/${"a".repeat(DEMO_LIMITS.urlMaxLength)}`],
  ];

  for (const field of ["liveUrl", "repoUrl", "screenshotUrl"] as const) {
    it.each(badUrls)(`rejects ${field}: %s`, async (_label, value) => {
      const { owner, team } = await startedTeam();
      const result = await submitDemo(owner.id, input(team.id, { [field]: value }), testDeps());
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error.code).toBe("VALIDATION");
      expect(Object.keys(result.error.fieldErrors ?? {})).toEqual([field]);
      expect(await db.demo.count()).toBe(0);
    });
  }

  it("requires liveUrl and repoUrl but not screenshotUrl", async () => {
    const { owner, team } = await startedTeam();
    const missing = await submitDemo(owner.id, input(team.id, { liveUrl: "", repoUrl: "  " }), testDeps());
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(Object.keys(missing.error.fieldErrors ?? {}).sort()).toEqual(["liveUrl", "repoUrl"]);

    const noShot = await submitDemo(owner.id, input(team.id, { screenshotUrl: "" }), testDeps());
    expect(noShot.ok).toBe(true);
    expect(await db.demo.findFirstOrThrow()).toMatchObject({ screenshotUrl: null });
  });

  it("accepts a URL of exactly the maximum length", async () => {
    const { owner, team } = await startedTeam();
    const base = "https://example.com/";
    const longest = base + "a".repeat(DEMO_LIMITS.urlMaxLength - base.length);
    const result = await submitDemo(owner.id, input(team.id, { liveUrl: longest }), testDeps());
    expect(result.ok).toBe(true);
  });

  it("enforces description length (min and max, after trimming)", async () => {
    const { owner, team } = await startedTeam();
    const tooShort = "x".repeat(DEMO_LIMITS.descriptionMin - 1);
    const tooLong = "x".repeat(DEMO_LIMITS.descriptionMax + 1);
    for (const description of [tooShort, `   ${tooShort}   `, tooLong]) {
      const result = await submitDemo(owner.id, input(team.id, { description }), testDeps());
      expect(result).toMatchObject({ ok: false, error: { code: "VALIDATION", fieldErrors: { description: expect.any(Array) } } });
    }
    for (const description of ["x".repeat(DEMO_LIMITS.descriptionMin), "x".repeat(DEMO_LIMITS.descriptionMax)]) {
      expect((await submitDemo(owner.id, input(team.id, { description }), testDeps())).ok).toBe(true);
    }
  });

  it("lets a slot member (not only the owner) submit; first submit ships the team", async () => {
    const { member, team } = await startedTeam();
    const result = await submitDemo(member.id, input(team.id), testDeps());
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const demo = await db.demo.findUniqueOrThrow({ where: { teamId: team.id } });
    expect(demo).toMatchObject({ id: result.data.demoId, submittedById: member.id, ...VALID });
    expect(await db.team.findUniqueOrThrow({ where: { id: team.id } })).toMatchObject({
      status: "SHIPPED",
      shippedAt: TEST_NOW,
    });
  });

  it("a second submit edits the same row; shippedAt and submitter are unchanged", async () => {
    const { owner, member, team } = await startedTeam();
    const first = await submitDemo(owner.id, input(team.id), testDeps());
    const later = new Date(TEST_NOW.getTime() + 60 * 60 * 1000);
    const second = await submitDemo(
      member.id,
      input(team.id, { liveUrl: "https://v2.example.com", description: "Version two, now with more snacks.", screenshotUrl: "" }),
      testDeps({ now: later }),
    );

    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.data.demoId).toBe(first.data.demoId);
    expect(await db.demo.count()).toBe(1);
    expect(await db.demo.findUniqueOrThrow({ where: { teamId: team.id } })).toMatchObject({
      liveUrl: "https://v2.example.com",
      description: "Version two, now with more snacks.",
      screenshotUrl: null,
      submittedById: owner.id,
    });
    expect(await db.team.findUniqueOrThrow({ where: { id: team.id } })).toMatchObject({
      status: "SHIPPED",
      shippedAt: TEST_NOW,
    });
  });

  it("rejects a submit after the weekend has closed", async () => {
    const { owner, idea, team } = await startedTeam();
    const afterClose = new Date(weekendEnd(idea.weekendDate).getTime() + 24 * 60 * 60 * 1000);
    const result = await submitDemo(owner.id, input(team.id), testDeps({ now: afterClose }));
    expect(result).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
    expect(await db.demo.count()).toBe(0);
  });

  it("boundary: allowed 1 ms before Monday 00:00 UTC, refused exactly at it", async () => {
    const { owner, idea, team } = await startedTeam();
    const close = weekendEnd(idea.weekendDate);
    expect(close.toISOString()).toBe("2026-01-12T00:00:00.000Z");

    const justBefore = await submitDemo(owner.id, input(team.id), testDeps({ now: new Date(close.getTime() - 1) }));
    expect(justBefore.ok).toBe(true);

    const atClose = await submitDemo(owner.id, input(team.id, { description: "An edit made exactly at the deadline." }), testDeps({ now: close }));
    expect(atClose).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
    expect((await db.demo.findFirstOrThrow()).description).toBe(VALID.description);
  });

  it("refuses edits after the deadline on an already SHIPPED team", async () => {
    const { owner, idea, team } = await startedTeam();
    expect((await submitDemo(owner.id, input(team.id), testDeps())).ok).toBe(true);
    const result = await submitDemo(owner.id, input(team.id), testDeps({ now: weekendEnd(idea.weekendDate) }));
    expect(result).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
  });

  it("two members submitting at once still produce one demo", async () => {
    const { owner, member, team } = await startedTeam();
    const results = await Promise.all([
      submitDemo(owner.id, input(team.id), testDeps()),
      submitDemo(member.id, input(team.id, { liveUrl: "https://other.example.com" }), testDeps()),
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(await db.demo.count()).toBe(1);
  });
});
