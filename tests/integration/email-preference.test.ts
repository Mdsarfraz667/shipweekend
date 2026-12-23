import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The page reads the client address; outside a request Next.js has no headers to give.
const page = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("next/headers", () => ({ headers: async () => page.headers }));

import { POST } from "@/app/api/unsubscribe/route";
import UnsubscribePage from "@/app/unsubscribe/page";
import { db } from "@/server/db";
import { signUnsubscribeToken } from "@/server/email/unsubscribe-token";
import { updateEmailPreference } from "@/server/services/email-preference";
import { RATE_LIMITS } from "@/config/rate-limits";
import { invalidTokenLimiter } from "@/server/email/unsubscribe-limit";
import { resetDb } from "../setup/reset-db";
import { createUser, testDeps } from "../factories";

const SECRET = "integration-secret-not-real";
const ONE_CLICK = "List-Unsubscribe=One-Click";
const PAGE_FORM = "source=page";

beforeEach(async () => {
  vi.stubEnv("AUTH_SECRET", SECRET);
  await resetDb();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function post(token: string, body: string, address = "203.0.113.1"): Promise<Response> {
  return POST(
    new Request(`http://localhost/api/unsubscribe?token=${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": address },
      body,
    }),
  );
}

async function renderPage(token?: string): Promise<string> {
  const props = { params: Promise.resolve({}), searchParams: Promise.resolve(token === undefined ? {} : { token }) };
  return renderToStaticMarkup(await UnsubscribePage(props));
}

const wantsEmail = async (id: string) => (await db.user.findUniqueOrThrow({ where: { id } })).emailNotifications;

describe("updateEmailPreference", () => {
  it("is on by default and changes only the actor's own row", async () => {
    const [actor, other] = [await createUser(), await createUser()];
    expect(await wantsEmail(actor.id)).toBe(true);
    const off = await updateEmailPreference(actor.id, { emailNotifications: false, userId: other.id }, testDeps());
    expect(off).toEqual({ ok: true, data: { emailNotifications: false } });
    expect(await wantsEmail(actor.id)).toBe(false);
    expect(await wantsEmail(other.id)).toBe(true);
    await updateEmailPreference(actor.id, { emailNotifications: true }, testDeps());
    expect(await wantsEmail(actor.id)).toBe(true);
  });

  it("refuses anything that is not a boolean, and an unknown user", async () => {
    const actor = await createUser();
    expect(await updateEmailPreference(actor.id, { emailNotifications: "no" }, testDeps())).toMatchObject({
      ok: false,
      error: { code: "VALIDATION" },
    });
    expect(await updateEmailPreference("missing", { emailNotifications: false }, testDeps())).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
  });
});

describe("unsubscribe link", () => {
  it("GET shows a confirm button and changes nothing", async () => {
    const user = await createUser();
    const html = await renderPage(signUnsubscribeToken(user.id, SECRET));
    expect(html).toContain("Turn off emails</button>");
    expect(html).toContain('method="post"');
    expect(await wantsEmail(user.id)).toBe(true);
  });

  it("POST from the page turns emails off and goes back to the page with a relative 303; twice is fine", async () => {
    const [user, other] = [await createUser(), await createUser()];
    const token = signUnsubscribeToken(user.id, SECRET);
    for (let i = 0; i < 2; i += 1) {
      const response = await post(token, PAGE_FORM);
      expect(response.status).toBe(303);
      expect(response.headers.get("location")).toBe(`/unsubscribe?token=${token}`);
    }
    expect(await wantsEmail(user.id)).toBe(false);
    expect(await wantsEmail(other.id)).toBe(true);
    const html = await renderPage(token);
    expect(html).toContain("Emails are off");
    expect(html).not.toContain("<form");
  });

  it("one-click POST from a mail provider answers 200 without a redirect", async () => {
    const user = await createUser();
    const response = await post(signUnsubscribeToken(user.id, SECRET), ONE_CLICK);
    expect(response.status).toBe(200);
    expect(await wantsEmail(user.id)).toBe(false);
  });

  it("a wrong token changes nothing: 400 for a provider, the plain 'not valid' page for a person", async () => {
    const user = await createUser();
    const forged = signUnsubscribeToken(user.id, "another-secret");
    expect((await post(forged, ONE_CLICK)).status).toBe(400);
    const back = await post(forged, PAGE_FORM);
    expect([back.status, back.headers.get("location")]).toEqual([303, "/unsubscribe"]);
    expect((await post(user.id, ONE_CLICK)).status).toBe(400);
    expect(await wantsEmail(user.id)).toBe(true);
    for (const token of [forged, user.id, undefined]) {
      const html = await renderPage(token);
      expect(html).toContain("This link does not work");
      expect(html).not.toContain("<form");
    }
  });

  it.each([
    ["empty", ""],
    ["a NUL byte", `\u0000.${"A".repeat(43)}`],
    ["not an id", `a/../b.${"A".repeat(43)}`],
    ["over-long", `${"a".repeat(100_000)}.${"A".repeat(43)}`],
    ["an extra part", `abc.${"A".repeat(43)}.x`],
    ["a lone surrogate", "\uD800"],
  ])("refuses a malformed token before any database read: %s", async (_name, token) => {
    const reads = vi.spyOn(db.user, "findUnique");
    const writes = vi.spyOn(db.user, "updateMany");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const url = new URL("http://localhost/api/unsubscribe");
    url.searchParams.set("token", token);
    expect((await POST(new Request(url, { method: "POST", body: ONE_CLICK }))).status).toBe(400);
    expect((await POST(new Request(url, { method: "POST", body: PAGE_FORM }))).status).toBe(303);
    expect(await renderPage(token)).toContain("This link does not work");
    expect(reads).not.toHaveBeenCalled();
    expect(writes).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it("shows the 'not valid' page when the token parameter is repeated", async () => {
    const props = { params: Promise.resolve({}), searchParams: Promise.resolve({ token: ["a", "b"] }) };
    expect(renderToStaticMarkup(await UnsubscribePage(props))).toContain("This link does not work");
  });

  it("refuses an oversized body", async () => {
    const user = await createUser();
    expect((await post(signUnsubscribeToken(user.id, SECRET), "x".repeat(20_000))).status).toBe(413);
    expect(await wantsEmail(user.id)).toBe(true);
  });

  it("answers 500 without internals when the database fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(db.user, "updateMany").mockRejectedValue(new Error("secret db detail"));
    const response = await post(signUnsubscribeToken("someone", SECRET), ONE_CLICK);
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("secret db detail");
    expect(log).toHaveBeenCalled();
  });
});

describe("limit on wrong unsubscribe tokens", () => {
  const { limit, windowSeconds } = RATE_LIMITS.unsubscribeInvalid;
  const WRONG = `someone.${"A".repeat(43)}`;

  /** Each test uses its own address, because the counters live in this process. */
  async function useUpBudget(address: string): Promise<void> {
    for (let i = 0; i < limit; i += 1) expect((await post(WRONG, ONE_CLICK, address)).status).toBe(400);
  }

  it("answers 429 with Retry-After after the limit, from the page's form too; another address is fine", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await useUpBudget("203.0.113.10");
    for (const body of [ONE_CLICK, PAGE_FORM]) {
      const refused = await post(WRONG, body, "203.0.113.10");
      expect(refused.status).toBe(429);
      expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
      expect(Number(refused.headers.get("retry-after"))).toBeLessThanOrEqual(windowSeconds);
    }
    expect((await post(WRONG, ONE_CLICK, "203.0.113.11")).status).toBe(400);
    expect(await db.rateLimit.count()).toBe(0);
  });

  it("never refuses or counts a valid token, even after the budget is spent", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const address = "203.0.113.20";
    page.headers = new Headers({ "x-forwarded-for": address });
    const user = await createUser();
    const token = signUnsubscribeToken(user.id, SECRET);
    for (let i = 0; i <= limit; i += 1) expect(await renderPage(token)).toContain("Turn off emails</button>");
    // None of those were counted: the whole budget is still there.
    await useUpBudget(address);
    expect((await post(WRONG, ONE_CLICK, address)).status).toBe(429);
    expect(await renderPage(WRONG)).toContain("Too many");

    expect(await renderPage(token)).toContain("Turn off emails</button>");
    expect((await post(token, ONE_CLICK, address)).status).toBe(200);
    expect((await post(signUnsubscribeToken("deleted", SECRET), ONE_CLICK, address)).status).toBe(200);
    expect(await wantsEmail(user.id)).toBe(false);
  });

  it("lets the request through when the limiter fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(invalidTokenLimiter, "limit").mockRejectedValue(new Error("broken"));
    expect((await post(WRONG, ONE_CLICK, "203.0.113.30")).status).toBe(400);
    expect(await renderPage(WRONG)).toContain("This link does not work");
    expect(log).toHaveBeenCalledOnce();
  });
});
