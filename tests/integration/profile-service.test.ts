import { beforeEach, describe, expect, it } from "vitest";
import { PROFILE_LIMITS, SKILLS } from "@/config/profile";
import { db } from "@/server/db";
import { updateProfile } from "@/server/services/profile";
import { resetDb } from "../setup/reset-db";
import { TEST_NOW, createUser, testDeps } from "../factories";

beforeEach(resetDb);

const VALID_INPUT = {
  bio: "  I build small tools for developers.  ",
  skills: ["TypeScript", "react", "typescript", " Postgres "],
  experienceLevel: "ADVANCED",
  timezone: "Europe/Berlin",
  availability: "FULL_WEEKEND",
};

async function fieldErrorsFor(input: Record<string, unknown>) {
  const user = await createUser();
  const result = await updateProfile(user.id, input, testDeps());
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error("expected a validation error");
  expect(result.error.code).toBe("VALIDATION");
  // Nothing was written.
  const row = await db.user.findUniqueOrThrow({ where: { id: user.id } });
  expect(row.profileCompletedAt).toBeNull();
  expect(row.skills).toEqual([]);
  return result.error.fieldErrors ?? {};
}

describe("updateProfile validation", () => {
  it("rejects a bio longer than the limit", async () => {
    const errors = await fieldErrorsFor({ ...VALID_INPUT, bio: "x".repeat(PROFILE_LIMITS.bioMaxLength + 1) });
    expect(Object.keys(errors)).toEqual(["bio"]);
  });

  it("accepts a bio of exactly the limit", async () => {
    const user = await createUser();
    const bio = "x".repeat(PROFILE_LIMITS.bioMaxLength);
    const result = await updateProfile(user.id, { ...VALID_INPUT, bio }, testDeps());
    expect(result.ok).toBe(true);
  });

  it("rejects an unknown skill", async () => {
    const errors = await fieldErrorsFor({ ...VALID_INPUT, skills: ["typescript", "cobol-wizardry"] });
    expect(errors.skills?.[0]).toMatch(/cobol-wizardry/);
  });

  it("rejects zero skills", async () => {
    const errors = await fieldErrorsFor({ ...VALID_INPUT, skills: [] });
    expect(errors.skills).toEqual(["Choose at least one skill."]);
  });

  it("rejects more than the maximum number of distinct skills", async () => {
    const errors = await fieldErrorsFor({ ...VALID_INPUT, skills: SKILLS.slice(0, PROFILE_LIMITS.skillsMax + 1) });
    expect(errors.skills).toEqual([`Choose at most ${PROFILE_LIMITS.skillsMax} skills.`]);
  });

  it("counts skills after removing duplicates", async () => {
    const user = await createUser();
    const fifteen = SKILLS.slice(0, PROFILE_LIMITS.skillsMax);
    const result = await updateProfile(
      user.id,
      { ...VALID_INPUT, skills: [...fifteen, ...fifteen.map((s) => s.toUpperCase())] },
      testDeps(),
    );
    expect(result.ok).toBe(true);
  });

  it("rejects a bad experience level", async () => {
    const errors = await fieldErrorsFor({ ...VALID_INPUT, experienceLevel: "WIZARD" });
    expect(Object.keys(errors)).toEqual(["experienceLevel"]);
  });

  it("rejects a bad availability", async () => {
    const errors = await fieldErrorsFor({ ...VALID_INPUT, availability: "WEEKDAYS" });
    expect(Object.keys(errors)).toEqual(["availability"]);
  });

  it.each(["Mars/Olympus_Mons", "", "europe/berlin", "GMT+5"])("rejects the time zone %j", async (timezone) => {
    const errors = await fieldErrorsFor({ ...VALID_INPUT, timezone });
    expect(Object.keys(errors)).toEqual(["timezone"]);
  });

  it("accepts UTC", async () => {
    const user = await createUser();
    const result = await updateProfile(user.id, { ...VALID_INPUT, timezone: "UTC" }, testDeps());
    expect(result.ok).toBe(true);
  });

  it("reports every invalid field at once", async () => {
    const errors = await fieldErrorsFor({});
    expect(Object.keys(errors).sort()).toEqual(["availability", "experienceLevel", "skills", "timezone"]);
  });

  it("returns NOT_FOUND for an actor that does not exist", async () => {
    const result = await updateProfile("no-such-user", VALID_INPUT, testDeps());
    expect(result).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
  });
});

describe("updateProfile saving", () => {
  it("saves normalised data: trimmed bio, lowercase de-duplicated skills", async () => {
    const user = await createUser();
    const result = await updateProfile(user.id, VALID_INPUT, testDeps());
    expect(result.ok).toBe(true);

    const row = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.bio).toBe("I build small tools for developers.");
    expect(row.skills).toEqual(["typescript", "react", "postgres"]);
    expect(row.experienceLevel).toBe("ADVANCED");
    expect(row.timezone).toBe("Europe/Berlin");
    expect(row.availability).toBe("FULL_WEEKEND");
  });

  it("stores an empty bio as null", async () => {
    const user = await createUser({ bio: "old" });
    await updateProfile(user.id, { ...VALID_INPUT, bio: "   " }, testDeps());
    const row = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.bio).toBeNull();
  });

  it("sets profileCompletedAt on the first save and never changes it afterwards", async () => {
    const user = await createUser();
    const first = await updateProfile(user.id, VALID_INPUT, testDeps({ now: TEST_NOW }));
    expect(first).toMatchObject({ ok: true, data: { firstCompletion: true, profileCompletedAt: TEST_NOW } });

    const later = new Date(TEST_NOW.getTime() + 86_400_000);
    const second = await updateProfile(user.id, { ...VALID_INPUT, bio: "Changed" }, testDeps({ now: later }));
    expect(second).toMatchObject({ ok: true, data: { firstCompletion: false, profileCompletedAt: TEST_NOW } });

    const row = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.profileCompletedAt).toEqual(TEST_NOW);
    expect(row.bio).toBe("Changed");
  });
});

describe("updateProfile concurrency", () => {
  it("sets profileCompletedAt exactly once when two first saves race", async () => {
    const user = await createUser();
    const later = new Date(TEST_NOW.getTime() + 1000);
    const results = await Promise.all([
      updateProfile(user.id, VALID_INPUT, testDeps({ now: TEST_NOW })),
      updateProfile(user.id, VALID_INPUT, testDeps({ now: later })),
    ]);
    const firsts = results.filter((r) => r.ok && r.data.firstCompletion);
    expect(firsts).toHaveLength(1);
    const row = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect([TEST_NOW.getTime(), later.getTime()]).toContain(row.profileCompletedAt?.getTime());
  });
});

describe("updateProfile permissions", () => {
  it("only changes the actor's own row, even with smuggled identity fields", async () => {
    const actor = await createUser({ username: "actor-dev" });
    const victim = await createUser({ username: "victim-dev", bio: "Victim bio", skills: ["go"] });
    const victimBefore = await db.user.findUniqueOrThrow({ where: { id: victim.id } });

    const result = await updateProfile(
      actor.id,
      {
        ...VALID_INPUT,
        id: victim.id,
        userId: victim.id,
        username: "victim-dev",
        email: "attacker@example.com",
        gateStatus: "PASSED",
        profileCompletedAt: "2000-01-01T00:00:00.000Z",
      },
      testDeps(),
    );
    expect(result.ok).toBe(true);

    const victimAfter = await db.user.findUniqueOrThrow({ where: { id: victim.id } });
    expect(victimAfter).toEqual(victimBefore);

    const actorAfter = await db.user.findUniqueOrThrow({ where: { id: actor.id } });
    expect(actorAfter.username).toBe("actor-dev");
    expect(actorAfter.email).toBeNull();
    expect(actorAfter.gateStatus).toBe(actor.gateStatus);
    expect(actorAfter.profileCompletedAt).toEqual(TEST_NOW);
    expect(actorAfter.skills).toEqual(["typescript", "react", "postgres"]);
  });
});
