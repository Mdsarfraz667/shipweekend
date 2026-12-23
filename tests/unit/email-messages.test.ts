import { describe, expect, it } from "vitest";
import { buildRequestEmail, isUsableAddress, singleLine, type RequestEmailInput } from "@/server/email/messages";

const ORIGIN = "https://shipweekend.example";
const UNSUBSCRIBE_PAGE = `${ORIGIN}/unsubscribe?token=abc.def`;
const UNSUBSCRIBE_POST = `${ORIGIN}/api/unsubscribe?token=abc.def`;

function input(overrides: Partial<RequestEmailInput> = {}): RequestEmailInput {
  return {
    type: "JOIN_REQUEST_RECEIVED",
    to: "ana@example.test",
    ideaTitle: "Offline habit tracker",
    actorUsername: "ben-dev",
    ideaId: "idea_1",
    teamId: null,
    origin: ORIGIN,
    unsubscribePageUrl: UNSUBSCRIBE_PAGE,
    unsubscribePostUrl: UNSUBSCRIBE_POST,
    ...overrides,
  };
}

describe("buildRequestEmail", () => {
  it("tells the owner who asked, about which idea, and links to the idea", () => {
    const email = buildRequestEmail(input());
    expect(email.to).toBe("ana@example.test");
    expect(email.subject).toBe('ben-dev asked to join "Offline habit tracker"');
    expect(email.text).toContain('ben-dev asked to join your idea "Offline habit tracker".');
    expect(email.text).toContain(`${ORIGIN}/ideas/idea_1`);
  });

  it("tells an accepted requester and links to the team page", () => {
    const email = buildRequestEmail(input({ type: "JOIN_REQUEST_ACCEPTED", teamId: "team_9" }));
    expect(email.subject).toBe('You are on the team for "Offline habit tracker"');
    expect(email.text).toContain("ben-dev accepted your request");
    expect(email.text).toContain(`${ORIGIN}/teams/team_9`);
  });

  it("tells a declined requester without claiming the owner judged them, and links to the idea", () => {
    const email = buildRequestEmail(input({ type: "JOIN_REQUEST_DECLINED" }));
    expect(email.subject).toBe('Your request to join "Offline habit tracker" was declined');
    expect(email.text).toContain("ben-dev");
    expect(email.text).toMatch(/closed|started|filled/);
    expect(email.text).toContain(`${ORIGIN}/ideas/idea_1`);
  });

  it.each(["JOIN_REQUEST_RECEIVED", "JOIN_REQUEST_ACCEPTED", "JOIN_REQUEST_DECLINED"] as const)(
    "%s carries the unsubscribe page in the text and the one-click headers",
    (type) => {
      const email = buildRequestEmail(input({ type }));
      expect(email.text).toContain(UNSUBSCRIBE_PAGE);
      expect(email.headers).toEqual({
        "List-Unsubscribe": `<${UNSUBSCRIBE_POST}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      });
    },
  );

  it("strips CR, LF and other control characters from user text, so no header or line can be injected", () => {
    const email = buildRequestEmail(
      input({ ideaTitle: "Nice\r\nBcc: victim@example.test\u2028\u0000\u202Eidea", actorUsername: "ben\r\nX-Evil: 1" }),
    );
    expect(email.subject).not.toMatch(/[\r\n\u2028\u0000\u202E]/);
    expect(email.subject).toBe('ben X-Evil: 1 asked to join "Nice Bcc: victim@example.test idea"');
    expect(email.text.split("\n").some((line) => line.startsWith("Bcc:") || line.startsWith("X-Evil:"))).toBe(false);
  });

  it("is plain text only: markup in a title stays literal text and there is no HTML part", () => {
    const email = buildRequestEmail(input({ ideaTitle: "<img src=x onerror=alert(1)>" }));
    expect(email).not.toHaveProperty("html");
    expect(email.text).toContain('"<img src=x onerror=alert(1)>"');
  });

  it("cuts a very long title and falls back when the actor or idea is gone", () => {
    const long = buildRequestEmail(input({ ideaTitle: "x".repeat(500) }));
    expect(long.subject.length).toBeLessThan(160);
    const gone = buildRequestEmail(input({ actorUsername: null }));
    expect(gone.subject).toBe('Someone asked to join "Offline habit tracker"');
  });

  it("percent-encodes ids in links", () => {
    expect(buildRequestEmail(input({ ideaId: "a/../b" })).text).toContain(`${ORIGIN}/ideas/a%2F..%2Fb`);
  });
});

describe("singleLine", () => {
  it("collapses whitespace and cuts on whole characters", () => {
    expect(singleLine("  a \t\n b ", 10)).toBe("a b");
    expect(singleLine("😀😀😀", 2)).toBe("😀…");
  });
});

describe("isUsableAddress", () => {
  it.each(["a@example.test", "first.last+tag@sub.example.test"])("accepts %s", (address) => {
    expect(isUsableAddress(address)).toBe(true);
  });
  it.each(["", "nope", "a@b\r\nBcc: c@example.test", "a@example.test, b@example.test", "A <a@example.test>", "a b@example.test"])(
    "refuses %j",
    (address) => {
      expect(isUsableAddress(address)).toBe(false);
    },
  );
});
