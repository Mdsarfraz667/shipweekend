import { describe, expect, it } from "vitest";
import {
  bestFit,
  canonicalSkill,
  fitLabel,
  isKnownTimeZone,
  matchRole,
  normaliseSkillText,
  roleSkills,
  sharedDaytimeHours,
  type DeveloperMatchInput,
  type MatchResult,
  type OwnerMatchInput,
} from "@/lib/matching";

const WINTER_SATURDAY = new Date("2026-01-10T00:00:00.000Z");
/** US daylight saving started 2026-03-08; Europe changes only on 2026-03-29. */
const US_DST_ONLY_SATURDAY = new Date("2026-03-14T00:00:00.000Z");
const SUMMER_SATURDAY = new Date("2026-07-11T00:00:00.000Z");

const developer = (overrides: Partial<DeveloperMatchInput> = {}): DeveloperMatchInput => ({
  skills: ["typescript", "nodejs"],
  experienceLevel: "ADVANCED",
  timezone: "Europe/Berlin",
  ...overrides,
});
const owner = (overrides: Partial<OwnerMatchInput> = {}): OwnerMatchInput => ({
  experienceLevel: "ADVANCED",
  timezone: "Europe/Berlin",
  ...overrides,
});
const idea = (stack: string[] = ["typescript", "node.js", "postgresql"]) => ({ stack, weekendDate: WINTER_SATURDAY });

function reason(result: MatchResult, kind: MatchResult["reasons"][number]["kind"]) {
  return result.reasons.find((r) => r.kind === kind);
}

describe("skill normalisation", () => {
  it("lowercases and keeps letters and digits only", () => {
    expect(normaliseSkillText("Next.js")).toBe("nextjs");
    expect(normaliseSkillText("React Native")).toBe("reactnative");
    expect(normaliseSkillText("C#")).toBe("csharp");
    expect(normaliseSkillText("C++")).toBe("cplusplus");
  });

  it("maps tags to skill ids through both the id and the label", () => {
    expect(canonicalSkill("Next.js")).toBe("nextjs");
    expect(canonicalSkill("nextjs")).toBe("nextjs");
    expect(canonicalSkill("Node.js")).toBe("nodejs");
    expect(canonicalSkill("nodejs")).toBe("nodejs");
    expect(canonicalSkill("C#")).toBe("csharp");
    expect(canonicalSkill("csharp")).toBe("csharp");
    expect(canonicalSkill("PostgreSQL")).toBe("postgres");
    expect(canonicalSkill("Machine learning")).toBe("machine-learning");
    expect(canonicalSkill("golang")).toBe("go");
  });

  it("keeps unknown tags as their normalised text", () => {
    expect(canonicalSkill("GitHub API")).toBe("githubapi");
  });

  it("counts a stack tag as known whichever spelling is used", () => {
    const result = matchRole({
      developer: developer({ skills: ["nextjs", "csharp", "nodejs"] }),
      owner: owner(),
      idea: idea(["next.js", "c#", "node.js"]),
      role: "Developer",
    });
    expect(reason(result, "stack")).toMatchObject({ known: ["Next.js", "C#", "Node.js"], missing: [], total: 3 });
  });
});

describe("stack sentence", () => {
  it("names known and missing technologies", () => {
    const result = matchRole({ developer: developer(), owner: owner(), idea: idea(), role: "Developer" });
    expect(reason(result, "stack")?.sentence).toBe(
      "You know 2 of the 3 stack technologies: TypeScript, Node.js. Missing: PostgreSQL.",
    );
  });

  it("keeps an unknown tag as written in the missing list", () => {
    const result = matchRole({ developer: developer({ skills: ["go"] }), owner: owner(), idea: idea(["github api"]), role: "x" });
    expect(reason(result, "stack")?.sentence).toBe("You do not know the stack technology. Missing: github api.");
  });

  it("handles all known and none known, and speaks about the requester to the owner", () => {
    const all = matchRole({ developer: developer(), owner: owner(), idea: idea(["typescript", "nodejs"]), role: "x" });
    expect(reason(all, "stack")?.sentence).toBe("You know all 2 stack technologies: TypeScript, Node.js.");
    const none = matchRole({
      developer: developer({ skills: ["go"] }),
      owner: owner(),
      idea: idea(),
      role: "x",
      perspective: "owner",
    });
    expect(reason(none, "stack")?.sentence).toBe(
      "Knows none of the 3 stack technologies. Missing: TypeScript, Node.js, PostgreSQL.",
    );
  });
});

describe("role keywords", () => {
  it("maps role names to skill groups by keyword", () => {
    expect(roleSkills("Backend")).toContain("go");
    expect(roleSkills("Front-end developer")).toContain("react");
    expect(roleSkills("UI/UX Designer")).toEqual(["ui-design", "ux-research"]);
    expect(roleSkills("QA")).toEqual(["testing"]);
    expect(roleSkills("Mobile")).toContain("react-native");
    expect(roleSkills("Docs writer")).toEqual(["technical-writing"]);
    expect(roleSkills("Full-stack")).toEqual(expect.arrayContaining(["react", "nodejs"]));
  });

  it("does not match short keywords inside longer words", () => {
    // "build" contains "ui", "rapid" contains "api": neither is a whole word.
    expect(roleSkills("Build rapid")).toEqual([]);
  });

  it("adds no role reason for an unknown role name", () => {
    const result = matchRole({ developer: developer(), owner: owner(), idea: idea(), role: "Hacker" });
    expect(reason(result, "role")).toBeUndefined();
    expect(result.reasons.map((r) => r.kind)).toEqual(["stack", "level", "timezone"]);
  });

  it("names the role skills the developer has, or typical ones when none match", () => {
    const has = matchRole({ developer: developer({ skills: ["go", "postgres"] }), owner: owner(), idea: idea(), role: "Backend" });
    expect(reason(has, "role")?.sentence).toBe("For the Backend role you bring: Go, PostgreSQL.");
    const none = matchRole({ developer: developer({ skills: ["go"] }), owner: owner(), idea: idea(), role: "Designer" });
    expect(reason(none, "role")?.sentence).toBe(
      "None of your skills are typical for the Designer role (for example UI design, UX research).",
    );
  });
});

describe("experience level sentence", () => {
  it("says same level or both levels", () => {
    const same = matchRole({ developer: developer(), owner: owner(), idea: idea(), role: "x" });
    expect(reason(same, "level")?.sentence).toBe("Advanced, the same level as the owner.");
    const different = matchRole({
      developer: developer({ experienceLevel: "INTERMEDIATE" }),
      owner: owner({ experienceLevel: "EXPERT" }),
      idea: idea(),
      role: "x",
    });
    expect(reason(different, "level")?.sentence).toBe("Intermediate; the owner is Expert.");
  });

  it("speaks to the owner about the requester", () => {
    const result = matchRole({
      developer: developer({ experienceLevel: "BEGINNER" }),
      owner: owner({ experienceLevel: "EXPERT" }),
      idea: idea(),
      role: "x",
      perspective: "owner",
    });
    expect(reason(result, "level")?.sentence).toBe("Beginner; you are Expert.");
  });

  it("handles a missing level", () => {
    const result = matchRole({ developer: developer(), owner: owner({ experienceLevel: null }), idea: idea(), role: "x" });
    expect(reason(result, "level")?.sentence).toBe("Advanced; the owner has not set a level.");
  });
});

describe("shared daytime hours", () => {
  it("is 13 hours in the same zone", () => {
    expect(sharedDaytimeHours("Europe/Berlin", "Europe/Berlin", WINTER_SATURDAY)).toBe(13);
    expect(sharedDaytimeHours("UTC", "UTC", SUMMER_SATURDAY)).toBe(13);
  });

  it("works out Berlin and Los Angeles in winter and summer", () => {
    // Winter: Berlin 08–21 UTC, LA 17–06 UTC → 4 h. Summer: Berlin 07–20, LA 16–05 → 4 h.
    expect(sharedDaytimeHours("Europe/Berlin", "America/Los_Angeles", WINTER_SATURDAY)).toBe(4);
    expect(sharedDaytimeHours("Europe/Berlin", "America/Los_Angeles", SUMMER_SATURDAY)).toBe(4);
  });

  it("is daylight-saving correct when only one zone has changed", () => {
    // LA already on UTC−7, Berlin still on UTC+1: Berlin 08–21 UTC, LA 16–05 UTC → 5 h.
    expect(sharedDaytimeHours("Europe/Berlin", "America/Los_Angeles", US_DST_ONLY_SATURDAY)).toBe(5);
    expect(sharedDaytimeHours("Europe/Berlin", "America/New_York", US_DST_ONLY_SATURDAY)).toBe(8);
    expect(sharedDaytimeHours("Europe/Berlin", "America/New_York", WINTER_SATURDAY)).toBe(7);
  });

  it("handles half-hour offsets", () => {
    // Kolkata (UTC+5:30) 03:30–16:30 UTC, Berlin 08–21 UTC → 8.5 h.
    expect(sharedDaytimeHours("Asia/Kolkata", "Europe/Berlin", WINTER_SATURDAY)).toBe(8.5);
  });

  it("is 0 for zones with no overlap", () => {
    expect(sharedDaytimeHours("Asia/Tokyo", "America/Los_Angeles", WINTER_SATURDAY)).toBe(0);
    expect(sharedDaytimeHours("Pacific/Kiritimati", "Pacific/Pago_Pago", WINTER_SATURDAY)).toBe(0);
  });

  it("returns null without throwing for an invalid or missing zone", () => {
    expect(isKnownTimeZone("Mars/Olympus_Mons")).toBe(false);
    expect(sharedDaytimeHours("Mars/Olympus_Mons", "UTC", WINTER_SATURDAY)).toBeNull();
    expect(sharedDaytimeHours(null, "UTC", WINTER_SATURDAY)).toBeNull();
    expect(sharedDaytimeHours("UTC", "", WINTER_SATURDAY)).toBeNull();
  });

  it("writes the sentence, and says unknown (0 hours) for an invalid zone", () => {
    const known = matchRole({
      developer: developer({ timezone: "Europe/Lisbon" }),
      owner: owner(),
      idea: idea(),
      role: "x",
    });
    expect(reason(known, "timezone")?.sentence).toBe("12 hours of shared daytime with the owner (Europe/Berlin).");

    const none = matchRole({ developer: developer({ timezone: "Asia/Tokyo" }), owner: owner({ timezone: "America/Los_Angeles" }), idea: idea(), role: "x" });
    expect(reason(none, "timezone")?.sentence).toBe("No shared daytime with the owner (America/Los_Angeles).");

    const invalid = matchRole({ developer: developer({ timezone: "Not/AZone" }), owner: owner(), idea: idea(), role: "x" });
    expect(reason(invalid, "timezone")).toMatchObject({
      hours: 0,
      known: false,
      sentence: "Your time zone is not set or not recognised, so shared daytime is unknown.",
    });

    const ownerUnknown = matchRole({ developer: developer(), owner: owner({ timezone: null }), idea: idea(), role: "x" });
    expect(reason(ownerUnknown, "timezone")?.sentence).toBe(
      "The owner's time zone is not set or not recognised, so shared daytime is unknown.",
    );

    const forOwner = matchRole({
      developer: developer({ timezone: "America/New_York" }),
      owner: owner(),
      idea: idea(),
      role: "x",
      perspective: "owner",
    });
    expect(reason(forOwner, "timezone")?.sentence).toBe("7 hours of shared daytime with you; they are in America/New_York.");
  });
});

describe("fit label thresholds", () => {
  const facts = { stackKnown: 0, stackTotal: 4, roleMatched: 0, sharedHours: 13 };

  it("Strong needs half the stack or a role skill, and 6+ hours", () => {
    expect(fitLabel({ ...facts, stackKnown: 2, sharedHours: 6 })).toBe("STRONG");
    expect(fitLabel({ ...facts, roleMatched: 1, sharedHours: 6 })).toBe("STRONG");
    expect(fitLabel({ ...facts, stackKnown: 2, sharedHours: 5.99 })).toBe("GOOD");
    expect(fitLabel({ ...facts, stackKnown: 1, sharedHours: 13 })).toBe("GOOD");
  });

  it("Good needs one matching skill and 3+ hours", () => {
    expect(fitLabel({ ...facts, stackKnown: 1, sharedHours: 3 })).toBe("GOOD");
    expect(fitLabel({ ...facts, roleMatched: 1, sharedHours: 3 })).toBe("GOOD");
    expect(fitLabel({ ...facts, stackKnown: 1, sharedHours: 2.99 })).toBe("PARTIAL");
  });

  it("is Partial with no matching skill, however many hours", () => {
    expect(fitLabel({ ...facts, sharedHours: 13 })).toBe("PARTIAL");
  });

  it("does not treat an empty stack as half known", () => {
    expect(fitLabel({ stackKnown: 0, stackTotal: 0, roleMatched: 0, sharedHours: 13 })).toBe("PARTIAL");
  });

  it("puts the label in the headline", () => {
    const result = matchRole({ developer: developer({ skills: ["go"] }), owner: owner(), idea: idea(), role: "Backend" });
    expect(result).toMatchObject({ label: "STRONG", labelText: "Strong fit", headline: "Strong fit for Backend" });
  });
});

describe("bestFit", () => {
  const make = (role: string, label: MatchResult["label"]): MatchResult => ({
    role,
    label,
    labelText: "",
    headline: "",
    reasons: [],
  });

  it("returns the highest label, first in slot order on ties", () => {
    expect(bestFit([make("A", "GOOD"), make("B", "STRONG"), make("C", "STRONG")])?.role).toBe("B");
    expect(bestFit([make("A", "PARTIAL"), make("B", "PARTIAL")])?.role).toBe("A");
    expect(bestFit([])).toBeNull();
  });
});
