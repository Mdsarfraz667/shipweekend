import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/unsubscribe/route";
import UnsubscribePage from "@/app/unsubscribe/page";
import { db } from "@/server/db";
import { signUnsubscribeToken } from "@/server/email/unsubscribe-token";
import { updateEmailPreference } from "@/server/services/email-preference";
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

function post(token: string, body: string): Promise<Response> {
  return POST(
    new Request(`http://localhost/api/unsubscribe?token=${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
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
    expect((await post(forged, PAGE_FORM)).status).toBe(303);
    expect((await post(user.id, ONE_CLICK)).status).toBe(400);
    expect(await wantsEmail(user.id)).toBe(true);
    for (const token of [forged, user.id, undefined]) {
      const html = await renderPage(token);
      expect(html).toContain("This link does not work");
      expect(html).not.toContain("<form");
    }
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
