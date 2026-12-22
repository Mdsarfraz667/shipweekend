import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { getEditableProfile, getPublicProfile } from "@/server/queries/profile";
import { resetDb } from "../setup/reset-db";
import { createUser } from "../factories";

beforeEach(resetDb);

const PUBLIC_KEYS = [
  "availability",
  "bio",
  "experienceLevel",
  "image",
  "memberSince",
  "name",
  "skills",
  "timezone",
  "username",
  "verified",
];

describe("getPublicProfile", () => {
  it("returns only public fields: no email, id, tokens or gate numbers", async () => {
    const user = await createUser({
      username: "public-dev",
      name: "Public Dev",
      email: "secret@example.com",
      bio: "Hello",
      skills: ["rust"],
      experienceLevel: "EXPERT",
      timezone: "Asia/Tokyo",
      availability: "FLEXIBLE",
      gate: "PASSED",
    });
    await db.account.create({
      data: {
        userId: user.id,
        type: "oauth",
        provider: "github",
        providerAccountId: "123",
        access_token: "gho_secret_token",
      },
    });

    const profile = await getPublicProfile("public-dev");
    expect(profile).not.toBeNull();
    expect(Object.keys(profile ?? {}).sort()).toEqual(PUBLIC_KEYS);
    expect(profile).toMatchObject({
      username: "public-dev",
      name: "Public Dev",
      bio: "Hello",
      skills: ["rust"],
      experienceLevel: "EXPERT",
      timezone: "Asia/Tokyo",
      availability: "FLEXIBLE",
      verified: true,
    });
    const serialised = JSON.stringify(profile);
    expect(serialised).not.toContain("secret@example.com");
    expect(serialised).not.toContain("gho_secret_token");
    expect(serialised).not.toContain(user.id);
  });

  it.each(["FAILED", "UNCHECKED", "ERROR"] as const)("is not verified when the stored gate is %s", async (gate) => {
    await createUser({ username: "gate-dev", gate });
    expect((await getPublicProfile("gate-dev"))?.verified).toBe(false);
  });

  it("finds a username case-insensitively, preferring an exact match", async () => {
    await createUser({ username: "Octo-Dev" });
    expect((await getPublicProfile("octo-dev"))?.username).toBe("Octo-Dev");
    expect((await getPublicProfile("OCTO-DEV"))?.username).toBe("Octo-Dev");

    await createUser({ username: "octo-dev" });
    expect((await getPublicProfile("octo-dev"))?.username).toBe("octo-dev");
  });

  it.each(["nobody-here", "", "bad name", "-dash", "a".repeat(40), "%2e%2e"])("returns null for %j", async (name) => {
    await createUser({ username: "someone" });
    expect(await getPublicProfile(name)).toBeNull();
  });
});

describe("getEditableProfile", () => {
  it("returns the user's own profile fields", async () => {
    const user = await createUser({ username: "edit-me", skills: ["go"], timezone: "UTC" });
    expect(await getEditableProfile(user.id)).toEqual({
      username: "edit-me",
      bio: null,
      skills: ["go"],
      experienceLevel: null,
      timezone: "UTC",
      availability: null,
      profileCompletedAt: null,
    });
  });
});
