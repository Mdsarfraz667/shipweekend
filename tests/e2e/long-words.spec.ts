import "dotenv/config";
import { randomUUID } from "node:crypto";
import type { Browser, Page } from "@playwright/test";
import { DEMO_LIMITS } from "../../src/config/demos";
import { IDEA_LIMITS, SEARCH_MAX_LENGTH } from "../../src/config/ideas";
import { JOIN_LIMITS } from "../../src/config/join";
import { PROFILE_LIMITS } from "../../src/config/profile";
import { TEAM_LIMITS } from "../../src/config/teams";
import { WEBHOOK_LIMITS } from "../../src/config/webhooks";
import { expect, test, type Pool } from "./db";
import { SLOW, expectNoHorizontalScroll } from "./helpers";
import { signedInContext } from "./join-helpers";
import {
  PAST_SATURDAY,
  completeProfile,
  seedDemo,
  seedJoinRequest,
  seedNotification,
  seedRoleSlot,
  seedTask,
  seedTeam,
  seedUser,
  upcomingSaturday,
  type SeededUser,
} from "./seed";

/*
 * User-written text can be one word as long as its limit allows. No page may scroll
 * sideways because of it at 320px. Every text field of every record is filled with such
 * a word, then each page that shows them is measured as each kind of viewer.
 */

const NARROW = { width: 320, height: 720 };
/** The letter is wide in every font, so the result does not depend on the machine's fonts. */
const word = (length: number, start = ""): string => start.padEnd(length, "W");
const longUrl = (host: string, length: number): string => word(length, `https://${host}/`);
/** GitHub display names have no limit in the app; logins have at most 39 characters. */
const NAME_LENGTH = 100;
const LOGIN_LENGTH = 39;

type World = Awaited<ReturnType<typeof seedWorld>>;
type Viewer = "owner" | "member" | "requester" | "visitor";
type Visit = { path: string; shows: string };

async function seedPerson(db: Pool, prefix: string): Promise<SeededUser> {
  const user = await seedUser(db, { prefix, gate: { status: "PASSED", mergedPrs: 40, contributions: 500 } });
  const username = `${user.username}-`.padEnd(LOGIN_LENGTH, "w");
  await db.query(`UPDATE "User" SET username = $2, name = $3, bio = $4 WHERE id = $1`, [
    user.id,
    username,
    word(NAME_LENGTH, prefix),
    word(PROFILE_LIMITS.bioMaxLength),
  ]);
  await completeProfile(db, user.id, {
    skills: ["product-management", "technical-writing", "typescript"],
    level: "EXPERT",
    timezone: "America/Argentina/ComodRivadavia",
  });
  return { ...user, username };
}

/** A team whose idea, roles, goal and links are all as long as allowed. */
async function seedLongTeam(db: Pool, options: Parameters<typeof seedTeam>[1]) {
  const title = word(IDEA_LIMITS.titleMax, `t${randomUUID().slice(0, 8)}`);
  const team = await seedTeam(db, { ...options, title });
  await db.query(`UPDATE "Idea" SET problem = $2, stack = $3 WHERE id = $1`, [
    team.ideaId,
    word(IDEA_LIMITS.problemMax),
    ["w".repeat(IDEA_LIMITS.stackTagMax), "m".repeat(IDEA_LIMITS.stackTagMax)],
  ]);
  await db.query(`UPDATE "RoleSlot" SET name = $2 WHERE "ideaId" = $1`, [team.ideaId, word(IDEA_LIMITS.roleNameMax, "Filled")]);
  await db.query(`UPDATE "Team" SET goal = $2, "repoUrl" = $3, "chatUrl" = $4 WHERE id = $1`, [
    team.teamId,
    word(TEAM_LIMITS.goalMax),
    longUrl("github.com", TEAM_LIMITS.urlMax),
    longUrl("chat.example.com", TEAM_LIMITS.urlMax),
  ]);
  return team;
}

/** Push and pull request events with the longest branch, commit message, PR title and login. */
async function seedRepoEvents(db: Pool, teamId: string): Promise<void> {
  const text = word(WEBHOOK_LIMITS.textMax);
  const events = [
    ["PUSH", word(WEBHOOK_LIMITS.branchMax), text, null, null],
    ["PULL_REQUEST_OPENED", null, null, 7, text],
  ];
  for (const [type, branch, message, number, title] of events) {
    await db.query(
      `INSERT INTO "RepoEvent" (id, "teamId", "deliveryId", type, "actorLogin", branch, "commitCount",
         "commitMessage", "prNumber", "prTitle", url, "occurredAt")
       VALUES ($1, $2, $1, $3::"RepoEventType", $4, $5, 2, $6, $7, $8, $9, now() AT TIME ZONE 'UTC')`,
      [`e2e_${randomUUID()}`, teamId, type, word(LOGIN_LENGTH), branch, message, number, title, longUrl("github.com", 200)],
    );
  }
}

async function seedTeamWork(db: Pool, teamId: string, owner: SeededUser, member: SeededUser): Promise<void> {
  const title = word(TEAM_LIMITS.taskTitleMax);
  await seedTask(db, { teamId, title, createdById: owner.id, assigneeId: member.id });
  await seedTask(db, { teamId, title, createdById: owner.id, done: true });
  await db.query(
    `INSERT INTO "ProgressUpdate" (id, "teamId", "authorId", body, "createdAt") VALUES ($1, $2, $3, $4, now() AT TIME ZONE 'UTC')`,
    [`e2e_${randomUUID()}`, teamId, member.id, word(TEAM_LIMITS.updateBodyMax)],
  );
  await seedRepoEvents(db, teamId);
}

async function seedLongDemo(db: Pool, teamId: string, owner: SeededUser): Promise<string> {
  const demoId = await seedDemo(db, teamId, owner.id);
  await db.query(`UPDATE "Demo" SET description = $2, "liveUrl" = $3, "repoUrl" = $4 WHERE id = $1`, [
    demoId,
    word(DEMO_LIMITS.descriptionMax),
    longUrl("live.example.com", DEMO_LIMITS.urlMaxLength),
    longUrl("github.com", DEMO_LIMITS.urlMaxLength),
  ]);
  return demoId;
}

async function seedWorld(db: Pool) {
  const [owner, member, requester, visitor] = await Promise.all(["lwo", "lwm", "lwr", "lwv"].map((p) => seedPerson(db, p)));
  const members = [owner, member];
  const forming = await seedLongTeam(db, { members, status: "FORMING", weekendDate: upcomingSaturday() });
  const openRole = await seedRoleSlot(db, forming.ideaId, word(IDEA_LIMITS.roleNameMax, "Open"), 1);
  await seedRoleSlot(db, forming.ideaId, word(IDEA_LIMITS.roleNameMax, "Other"), 2);
  const message = word(JOIN_LIMITS.messageMaxLength);
  await seedJoinRequest(db, { ideaId: forming.ideaId, roleSlotId: openRole, userId: requester.id, message });

  const started = await seedLongTeam(db, { members, status: "STARTED", weekendDate: upcomingSaturday() });
  await seedTeamWork(db, started.teamId, owner, member);
  const shipped = await seedLongTeam(db, { members, status: "SHIPPED", weekendDate: PAST_SATURDAY });
  await seedTeamWork(db, shipped.teamId, owner, member);
  const demoId = await seedLongDemo(db, shipped.teamId, owner);
  const missed = await seedLongTeam(db, { members: [owner], status: "FORMING", weekendDate: PAST_SATURDAY });

  for (const type of ["JOIN_REQUEST_RECEIVED", "JOIN_REQUEST_ACCEPTED", "JOIN_REQUEST_DECLINED", "TEAM_STARTED", "DEMO_SUBMITTED"] as const) {
    await seedNotification(db, { userId: owner.id, type, actorId: member.id, ideaId: shipped.ideaId, teamId: shipped.teamId });
  }
  return { owner, member, requester, visitor, forming, started, shipped, missed, demoId };
}

/** Opens a page, checks that it really shows the long text, and measures it. Soft: one run names every bad page. */
async function measure(page: Page, viewer: string, { path, shows }: Visit): Promise<void> {
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible(SLOW);
  await expect(page.locator("main"), `${path} as ${viewer} shows the long text`).toContainText(shows, SLOW);
  await expect.soft(expectNoHorizontalScroll(page, `${path} as ${viewer}`)).resolves.toBeUndefined();
}

async function measureAs(browser: Browser, w: World, viewer: Viewer, visits: Visit[]): Promise<void> {
  const { context, page } = await signedInContext(browser, w[viewer].username, "PASSED", "/demos");
  try {
    await page.setViewportSize(NARROW);
    for (const visit of visits) await measure(page, viewer, visit);
  } finally {
    await context.close();
  }
}

/** The pages anyone can open. */
function publicPages(w: World): Visit[] {
  const nothing = word(SEARCH_MAX_LENGTH, `none${randomUUID().slice(0, 8)}`);
  return [
    { path: `/ideas?q=${w.forming.title}`, shows: w.forming.title },
    { path: `/ideas?q=${nothing}`, shows: nothing },
    { path: `/ideas/${w.forming.ideaId}`, shows: w.forming.title },
    { path: `/ideas/${w.started.ideaId}`, shows: w.started.title },
    { path: `/ideas/${w.missed.ideaId}`, shows: w.missed.title },
    { path: `/teams/${w.forming.teamId}`, shows: w.forming.title },
    { path: `/teams/${w.started.teamId}`, shows: word(TEAM_LIMITS.taskTitleMax) },
    { path: `/teams/${w.shipped.teamId}`, shows: word(TEAM_LIMITS.updateBodyMax) },
    { path: `/demos/${w.demoId}`, shows: w.shipped.title },
    { path: `/u/${w.owner.username}`, shows: w.shipped.title },
  ];
}

/** Moves the seeded idea and demo to the front of the "newest" lists, where parallel tests also add rows. */
async function showFirst(db: Pool, w: World): Promise<void> {
  await db.query(`UPDATE "Idea" SET "createdAt" = (SELECT max("createdAt") + interval '1 millisecond' FROM "Idea") WHERE id = $1`, [w.forming.ideaId]);
  await db.query(`UPDATE "Demo" SET "createdAt" = (SELECT max("createdAt") + interval '1 millisecond' FROM "Demo") WHERE id = $1`, [w.demoId]);
}

test("public pages wrap words longer than a 320px screen", async ({ page, db }) => {
  test.slow();
  const w = await seedWorld(db);
  await page.setViewportSize(NARROW);
  for (const visit of publicPages(w)) await measure(page, "anyone", visit);

  for (const [path, titles] of [
    ["/", [w.forming.title, w.shipped.title]],
    ["/demos", [w.shipped.title]],
  ] as const) {
    await expect(async () => {
      await showFirst(db, w);
      await page.goto(path);
      for (const title of titles) await expect(page.locator("main")).toContainText(title, { timeout: 5_000 });
    }).toPass(SLOW);
    await expect.soft(expectNoHorizontalScroll(page, path)).resolves.toBeUndefined();
  }
});

test("the owner's pages wrap words longer than a 320px screen", async ({ browser, db }) => {
  test.slow();
  const w = await seedWorld(db);
  const message = word(JOIN_LIMITS.messageMaxLength);
  await measureAs(browser, w, "owner", [
    { path: `/ideas/${w.forming.ideaId}`, shows: message },
    { path: `/ideas/${w.forming.ideaId}/edit`, shows: "Edit idea" },
    { path: `/ideas/${w.missed.ideaId}`, shows: w.missed.title },
    { path: `/teams/${w.forming.teamId}`, shows: w.forming.title },
    { path: `/teams/${w.started.teamId}`, shows: word(WEBHOOK_LIMITS.branchMax) },
    { path: `/teams/${w.shipped.teamId}`, shows: word(DEMO_LIMITS.descriptionMax) },
    { path: "/dashboard", shows: message },
    { path: "/notifications", shows: w.shipped.title },
    { path: "/settings/profile", shows: "Email" },
    { path: `/u/${w.owner.username}`, shows: word(PROFILE_LIMITS.bioMaxLength) },
  ]);
});

test("the owner's webhook steps fit a 320px screen, before and after the secret is shown (D-034)", async ({ browser, db }) => {
  test.slow();
  const w = await seedWorld(db);
  const { context, page } = await signedInContext(browser, w.owner.username, "PASSED", "/demos");
  try {
    await page.setViewportSize(NARROW);
    await measure(page, "owner", { path: `/teams/${w.started.teamId}`, shows: `/api/webhooks/github/${w.started.teamId}` });
    await page.getByRole("button", { name: "Show webhook secret" }).click();
    await expect(page.getByRole("textbox", { name: "Webhook secret" })).toHaveValue(/^[0-9a-f]{64}$/, SLOW);
    await expectNoHorizontalScroll(page, "team page with the webhook secret shown");
  } finally {
    await context.close();
  }
});

test("the pages of members, requesters and visitors wrap words longer than a 320px screen", async ({ browser, db }) => {
  test.slow();
  const w = await seedWorld(db);
  const idea = { path: `/ideas/${w.forming.ideaId}`, shows: w.forming.title };
  await measureAs(browser, w, "member", [
    idea,
    { path: `/teams/${w.started.teamId}`, shows: w.started.title },
    { path: `/teams/${w.shipped.teamId}`, shows: w.shipped.title },
    { path: "/dashboard", shows: w.started.title },
  ]);
  await measureAs(browser, w, "requester", [idea, { path: "/dashboard", shows: w.forming.title }]);
  await measureAs(browser, w, "visitor", [idea, { path: `/ideas?q=${w.forming.title}`, shows: w.forming.title }]);
});
