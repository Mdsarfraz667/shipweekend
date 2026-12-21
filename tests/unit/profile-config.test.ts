import { describe, expect, it } from "vitest";
import {
  AVAILABILITIES,
  EXPERIENCE_LEVELS,
  SKILLS,
  isSkill,
  isValidTimeZone,
  skillLabel,
  timeZones,
} from "@/config/profile";
import { Availability, ExperienceLevel } from "@/generated/prisma/enums";

describe("profile config", () => {
  it("lists exactly the Prisma enum values", () => {
    expect([...EXPERIENCE_LEVELS].sort()).toEqual(Object.values(ExperienceLevel).sort());
    expect([...AVAILABILITIES].sort()).toEqual(Object.values(Availability).sort());
  });

  it("stores skills as unique lowercase ids", () => {
    expect(SKILLS.every((s) => s === s.toLowerCase())).toBe(true);
    expect(new Set(SKILLS).size).toBe(SKILLS.length);
    expect(isSkill("typescript")).toBe(true);
    expect(isSkill("toString")).toBe(false);
    expect(skillLabel("csharp")).toBe("C#");
    expect(skillLabel("unknown")).toBe("unknown");
  });

  it("validates IANA time zones and includes UTC", () => {
    expect(timeZones()).toContain("UTC");
    expect(isValidTimeZone("UTC")).toBe(true);
    expect(isValidTimeZone("America/New_York")).toBe(true);
    expect(isValidTimeZone("Not/AZone")).toBe(false);
  });
});
