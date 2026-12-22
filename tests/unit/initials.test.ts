import { describe, expect, it } from "vitest";
import { initials } from "@/lib/initials";

describe("initials", () => {
  it("uses the display name first: first letters of the first two words", () => {
    expect(initials({ name: "Ana Nunes", username: "seed-ana" })).toBe("AN");
    expect(initials({ name: "Mary Ann Smith", username: "m" })).toBe("MA");
  });

  it("ignores parenthetical notes such as the seed users' '(seed)'", () => {
    expect(initials({ name: "Ana (seed)", username: "seed-ana" })).toBe("AN");
    expect(initials({ name: "Hugo (seed, fails the gate)", username: "seed-hugo" })).toBe("HU");
  });

  it("a one-word name gives its first two letters", () => {
    expect(initials({ name: "ben", username: "seed-ben" })).toBe("BE");
  });

  it("falls back to the username, splitting on - _ and .", () => {
    expect(initials({ name: null, username: "seed-ana" })).toBe("SA");
    expect(initials({ name: "  ", username: "octocat" })).toBe("OC");
  });

  it("never returns an empty string", () => {
    expect(initials({ name: null, username: null })).toBe("?");
  });
});
