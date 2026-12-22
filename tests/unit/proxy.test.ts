import { describe, expect, it } from "vitest";
import { isProtectedPath } from "@/proxy";

describe("isProtectedPath", () => {
  it.each(["/onboarding", "/settings", "/settings/profile", "/ideas/new", "/ideas/abc123/edit", "/notifications"])(
    "%s is protected",
    (path) => expect(isProtectedPath(path)).toBe(true),
  );
  it.each(["/", "/ideas", "/ideas/abc123", "/demos", "/signin", "/u/octocat", "/settingsx", "/notificationsx"])(
    "%s is public",
    (path) => expect(isProtectedPath(path)).toBe(false),
  );

  it("/dashboard is protected; look-alike paths are not", () => {
    expect(isProtectedPath("/dashboard")).toBe(true);
    expect(isProtectedPath("/dashboardx")).toBe(false);
  });
});
