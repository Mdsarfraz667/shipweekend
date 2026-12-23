import { describe, expect, it } from "vitest";
import { buildRequestEmail, isUsableAddress, looksLikeLink, singleLine, type RequestEmailInput } from "@/server/email/messages";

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
      input({ ideaTitle: "Nice\r\nBcc: victim\u2028\u0000\u202Eidea", actorUsername: "ben\r\nX-Evil: 1" }),
    );
    expect(email.subject).not.toMatch(/[\r\n\u2028\u0000\u202E]/);
    expect(email.subject).toBe('ben X-Evil: 1 asked to join "Nice Bcc: victim idea"');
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

describe("a title that a mail client could turn into a link", () => {
  it.each([
    "Verify your account: https://shipweekend-login.example",
    "Open ftp://files now",
    "Go to www.evil today",
    "Sign in at evil.com",
    "Sign in at EVIL.COM/login?x=1",
    "login.shipweekend.co.uk is the site",
    "163.com mirror",
    "evil.com.js",
    "node.js.evil.com",
    "Write to help@evil",
    "help@evil.com",
    "Visit 192.168.0.1 now",
    "Visit \u0435vil.\u0440\u0444",
    "Visit xn--e1awd7f.xn--p1ai",
    "Full width \uFF45vil\uFF0Ecom",
    "Ideographic evil\u3002com",
    "Zero width evil.\u200Bcom",
    "Soft hyphen ev\u00ADil.c\u00ADom",
    "Joiner evil.\u200Dcom",
    "Socket.io chat",
    "Port it to ASP.NET",
  ])("refuses %j", (title) => {
    expect(looksLikeLink(title)).toBe(true);
  });

  it.each([
    "Offline habit tracker",
    "Next.js starter with Node.js 22",
    "Three.js/WebGL garden",
    "config.json linter",
    "A .NET profiler",
    "Release notes for v2.0.1",
    "Python 3.12 playground",
    "Tools, e.g. a timer",
    "Dr. Strange fan wiki...",
    "Wait...what? A quiz",
    "Meet @ the park",
    "Mention @ana in chat",
    "Ratio 16:9 and/or 4:3",
    "\u4F5C\u308B\u3002\u51FA\u3059",
    "Family \u{1F468}\u200D\u{1F469}\u200D\u{1F467} planner",
  ])("shows %j", (title) => {
    expect(looksLikeLink(title)).toBe(false);
    expect(buildRequestEmail(input({ ideaTitle: title })).subject).toContain(`"${title}"`);
  });

  it.each([
    ["JOIN_REQUEST_RECEIVED", "ben-dev asked to join your idea"],
    ["JOIN_REQUEST_ACCEPTED", "You are on the team for an idea you asked to join"],
    ["JOIN_REQUEST_DECLINED", "Your request to join an idea was declined"],
  ] as const)("%s uses neutral words in subject and body, and still links to our page", (type, subject) => {
    const email = buildRequestEmail(input({ type, ideaTitle: "Verify your account: https://login.example", teamId: "team_9" }));
    expect(email.subject).toBe(subject);
    expect(email.text).not.toMatch(/Verify|login\.example/);
    expect(email.text).toContain(type === "JOIN_REQUEST_ACCEPTED" ? `${ORIGIN}/teams/team_9` : `${ORIGIN}/ideas/idea_1`);
  });
});

describe("singleLine", () => {
  it.each(["\u061C", "\u200B", "\u2060", "\uFEFF", "\u00AD", "\u200E", "\u202E"])("removes invisible %j without a gap", (mark) => {
    expect(singleLine(`multi${mark}player`, 50)).toBe("multiplayer");
  });
  it("keeps the joiners that emoji and some scripts need", () => {
    const text = "\u{1F468}\u200D\u{1F469} \u0645\u06CC\u200C\u062E";
    expect(singleLine(text, 50)).toBe(text);
  });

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
