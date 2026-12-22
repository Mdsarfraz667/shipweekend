import { describe, expect, it } from "vitest";
import { isSafeHttpsUrl } from "@/server/services/teams";

describe("isSafeHttpsUrl", () => {
  it.each(["https://github.com/acme/app", "https://discord.gg/abc", "HTTPS://Example.com/path?q=1#x"])("accepts %s", (url) => {
    expect(isSafeHttpsUrl(url)).toBe(true);
  });

  it.each([
    "http://github.com",
    "javascript:alert(1)",
    "data:text/html,<b>x</b>",
    "https:github.com",
    "https://",
    "https://localhost",
    "https://u:p@github.com",
    "ftp://example.com",
    "github.com/acme",
    " ",
  ])("rejects %s", (url) => {
    expect(isSafeHttpsUrl(url)).toBe(false);
  });
});
