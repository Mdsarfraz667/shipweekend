import { describe, expect, it } from "vitest";
import { testLoginSchema } from "@/server/auth/test-login";

function usernameErrors(username: string): string[] {
  const result = testLoginSchema.safeParse({ username, gate: "PASSED" });
  return result.success ? [] : result.error.issues.filter((i) => i.path[0] === "username").map((i) => i.message);
}

describe("testLoginSchema username", () => {
  it("an empty username reports exactly one problem", () => {
    expect(usernameErrors("")).toEqual(["Username must be at least 2 characters."]);
    expect(usernameErrors("   ")).toEqual(["Username must be at least 2 characters."]);
  });

  it("a too-long username reports only the length", () => {
    expect(usernameErrors("a".repeat(40))).toEqual(["Username must be at most 39 characters."]);
  });

  it("a long-enough name with bad characters reports the pattern", () => {
    expect(usernameErrors("-bad")).toEqual(["Use letters, numbers and single hyphens (not at the start or end)."]);
    expect(usernameErrors("octocat")).toEqual([]);
  });
});
