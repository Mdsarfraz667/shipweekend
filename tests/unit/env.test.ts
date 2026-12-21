import { describe, expect, it } from "vitest";
import { githubApiMode, isTestLoginEnabled } from "@/config/env";

describe("isTestLoginEnabled", () => {
  it.each([
    { flag: "true", nodeEnv: "development", expected: true },
    { flag: "true", nodeEnv: "test", expected: true },
    { flag: "true", nodeEnv: undefined, expected: true },
    { flag: "true", nodeEnv: "production", expected: false },
    { flag: "false", nodeEnv: "development", expected: false },
    { flag: "TRUE", nodeEnv: "development", expected: false },
    { flag: "1", nodeEnv: "development", expected: false },
    { flag: undefined, nodeEnv: "development", expected: false },
    { flag: undefined, nodeEnv: "production", expected: false },
  ])("flag=$flag NODE_ENV=$nodeEnv → $expected", ({ flag, nodeEnv, expected }) => {
    expect(isTestLoginEnabled({ ENABLE_TEST_LOGIN: flag, NODE_ENV: nodeEnv })).toBe(expected);
  });
});

describe("githubApiMode", () => {
  it("honours mock outside production only", () => {
    expect(githubApiMode({ GITHUB_API_MODE: "mock", NODE_ENV: "development" })).toBe("mock");
    expect(githubApiMode({ GITHUB_API_MODE: "mock", NODE_ENV: "production" })).toBe("live");
    expect(githubApiMode({ GITHUB_API_MODE: "live", NODE_ENV: "development" })).toBe("live");
    expect(githubApiMode({})).toBe("live");
  });
});
