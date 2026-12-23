import { describe, expect, it } from "vitest";
import { config, isProtectedPath } from "@/proxy";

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

describe("proxy matcher", () => {
  // The matcher is a path-to-regexp pattern that is also a valid JS regex here.
  const matcher = new RegExp(`^${config.matcher[0]}$`);

  it("never runs for the GitHub webhook route (no session, no redirect, body not buffered)", () => {
    expect(matcher.test("/api/webhooks/github/cm5team")).toBe(false);
    expect(isProtectedPath("/api/webhooks/github/cm5team")).toBe(false);
  });

  it("still runs for pages", () => {
    expect(matcher.test("/teams/abc")).toBe(true);
    expect(matcher.test("/dashboard")).toBe(true);
  });
});
