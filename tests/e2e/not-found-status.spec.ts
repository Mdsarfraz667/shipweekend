import type { APIRequestContext, Page } from "@playwright/test";
import { expect, test, type Pool } from "./db";
import { signInAs, uniqueUsername } from "./helpers";
import { PAST_SATURDAY, seedDemo, seedTeam, seedUser, upcomingSaturday, type TeamStatus } from "./seed";

/**
 * D-027: an unknown id answers a real HTTP 404 (the lookup runs before streaming starts),
 * and an id that exists still answers 200 and streams its loading skeleton.
 */

const UNKNOWN_PAGES = [
  { kind: "team", path: "/teams/does-not-exist", heading: "We could not find that team" },
  { kind: "demo", path: "/demos/does-not-exist", heading: "We could not find that demo" },
  { kind: "idea", path: "/ideas/does-not-exist", heading: "We could not find that idea" },
  { kind: "profile", path: "/u/no-such-developer", heading: "No developer with that username" },
] as const;

/** No row can have these ids; the first one made PostgreSQL fail before it was refused early. */
const MALFORMED_IDS = ["%00", "a".repeat(300), "a.b%20c"] as const;

const IDEA_NOT_FOUND = "We could not find that idea";

async function expectNotFound(page: Page, path: string, heading: string): Promise<void> {
  const response = await page.goto(path);
  expect(response?.status(), path).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
  await expect(page.locator('meta[name="robots"][content*="noindex"]').first()).toBeAttached();
}

/** The raw HTML, so the skeleton is seen even though the browser replaces it at once. */
async function expectStreamedPage(request: APIRequestContext, path: string, skeleton: string, content: string) {
  const response = await request.get(path);
  expect(response.status(), path).toBe(200);
  const html = await response.text();
  expect(html, `${path} streams its loading state`).toContain(skeleton);
  expect(html, `${path} has its content`).toContain(content);
}

async function seedDemoWithStatus(db: Pool, status: TeamStatus) {
  const owner = await seedUser(db, { prefix: "nf" });
  const team = await seedTeam(db, { members: [owner], status, weekendDate: PAST_SATURDAY });
  const demoId = await seedDemo(db, team.teamId, owner.id);
  return { ...team, owner, demoId };
}

for (const { kind, path, heading } of UNKNOWN_PAGES) {
  test(`signed out: an unknown ${kind} answers 404 with its not-found page`, async ({ page }) => {
    await expectNotFound(page, path, heading);
  });
}

for (const { kind, path, heading } of UNKNOWN_PAGES) {
  test(`signed out: a malformed ${kind} id answers 404 with its not-found page`, async ({ page }) => {
    const base = path.slice(0, path.lastIndexOf("/"));
    for (const id of MALFORMED_IDS) await expectNotFound(page, `${base}/${id}`, heading);
  });
}

test("signed in: every unknown id answers 404 with its not-found page", async ({ page }) => {
  await signInAs(page, uniqueUsername("nf"));
  for (const { path, heading } of UNKNOWN_PAGES) {
    await expectNotFound(page, path, heading);
  }
});

test("known ids answer 200 and still stream their loading state", async ({ request, db }) => {
  const seeded = await seedDemoWithStatus(db, "SHIPPED");
  await expectStreamedPage(request, `/teams/${seeded.teamId}`, "Loading the team…", seeded.title);
  await expectStreamedPage(request, `/demos/${seeded.demoId}`, "Loading demos…", seeded.title);
  await expectStreamedPage(request, `/ideas/${seeded.ideaId}`, "Loading idea…", seeded.title);
  await expectStreamedPage(request, `/u/${seeded.owner.username}`, "Loading profile…", `@${seeded.owner.username}`);
});

test("a demo whose team has not shipped answers exactly like an unknown demo", async ({ page, db }) => {
  const hidden = await seedDemoWithStatus(db, "STARTED");
  await expectNotFound(page, `/demos/${hidden.demoId}`, "We could not find that demo");
  await expect(page).toHaveTitle(/Demo not found/);
  expect(await page.content()).not.toContain(hidden.title);
});

test("idea edit: 404 for an unknown idea and for someone else's, 200 for the owner", async ({ page, db }) => {
  const username = uniqueUsername("nfown");
  await signInAs(page, username);
  const { rows } = await db.query<{ id: string }>(`SELECT id FROM "User" WHERE username = $1`, [username]);
  const weekendDate = upcomingSaturday();
  const own = await seedTeam(db, { members: [{ id: rows[0].id, username }], status: "FORMING", weekendDate });
  const other = await seedTeam(db, { members: [await seedUser(db, { prefix: "nf" })], status: "FORMING", weekendDate });

  await expectNotFound(page, "/ideas/does-not-exist/edit", IDEA_NOT_FOUND);
  await expectNotFound(page, `/ideas/${other.ideaId}/edit`, IDEA_NOT_FOUND);
  expect(await page.content()).not.toContain(other.title);

  await expectStreamedPage(page.request, `/ideas/${own.ideaId}/edit`, "Loading idea…", own.title);
});

test("idea edit, signed out: known and unknown ideas both go to sign-in", async ({ request, db }) => {
  const seeded = await seedDemoWithStatus(db, "FORMING");
  for (const id of [seeded.ideaId, "does-not-exist"]) {
    const response = await request.get(`/ideas/${id}/edit`, { maxRedirects: 0 });
    expect(response.status(), id).toBe(307);
    expect(response.headers().location).toContain("/signin?callbackUrl=");
  }
});

// The proxy only looks for a session cookie, so these requests get past it to the layout.
test("idea edit, invalid session cookie: known and unknown ideas both go to sign-in", async ({ request, db }) => {
  const seeded = await seedDemoWithStatus(db, "FORMING");
  for (const id of [seeded.ideaId, "does-not-exist"]) {
    const path = `/ideas/${id}/edit`;
    const headers = { cookie: "authjs.session-token=not-a-valid-token" };
    const response = await request.get(path, { maxRedirects: 0, headers });
    expect(response.status(), id).toBe(307);
    expect(response.headers().location).toBe(`/signin?callbackUrl=${encodeURIComponent(path)}`);
  }
});
