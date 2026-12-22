import { describe, expect, it } from "vitest";
import { GATE_ERROR_CONTENT, GATE_FAILED_CONTENT, gateNoticeContent } from "@/lib/ideas-gate-notice";

describe("gateNoticeContent", () => {
  it("GATE_FAILED explains the requirements and links to the profile settings with the numbers", () => {
    const content = gateNoticeContent("GATE_FAILED");

    expect(content).toBe(GATE_FAILED_CONTENT);
    expect(content.kind).toBe("failed");
    expect(content.action).toEqual({ label: "Go to profile settings", href: "/settings/profile#github-check" });
    expect(content.explanation).toMatch(/your numbers/i);
  });

  it("GATE_ERROR says GitHub could not be checked, that it is neither a pass nor a fail, and offers a retry", () => {
    const content = gateNoticeContent("GATE_ERROR");

    expect(content).toBe(GATE_ERROR_CONTENT);
    expect(content.kind).toBe("error");
    expect(content.title).toMatch(/could not check/i);
    expect(content.explanation).toMatch(/not a pass or a fail/i);
    expect(content.action).toEqual({ label: "Try again", href: "/ideas/new" });
  });

  it("never presents an error as a failure: unknown codes get the retry notice", () => {
    expect(gateNoticeContent("UNAUTHENTICATED").kind).toBe("error");
    expect(gateNoticeContent("").kind).toBe("error");
  });

  it("the two notices do not share a title or an action", () => {
    expect(GATE_FAILED_CONTENT.title).not.toBe(GATE_ERROR_CONTENT.title);
    expect(GATE_FAILED_CONTENT.action.href).not.toBe(GATE_ERROR_CONTENT.action.href);
  });
});
