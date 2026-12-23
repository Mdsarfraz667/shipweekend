import { beforeEach, describe, expect, it } from "vitest";
import { IDEAS_PAGE_SIZE } from "@/config/ideas";
import { EMPTY_FILTERS, parseIdeaFilters, type IdeaFilters } from "@/lib/ideas-filters";
import { listOpenIdeas } from "@/server/queries/ideas";
import { resetDb } from "../setup/reset-db";
import { addMember, createDemo, createIdeaWithTeam, createUser, startTeam, testDeps } from "../factories";

// Search (`q`, F-15) on real PostgreSQL. TEST_NOW is Wednesday 2026-01-07.
beforeEach(resetDb);

const SAT_1 = new Date("2026-01-10T00:00:00.000Z");
const SAT_2 = new Date("2026-01-17T00:00:00.000Z");
const SAT_3 = new Date("2026-01-24T00:00:00.000Z");
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** Filters as the page builds them: `q` goes through the real parser. */
function filters(q: string, overrides: Partial<IdeaFilters> = {}): IdeaFilters {
  return { ...EMPTY_FILTERS, q: parseIdeaFilters({ q }).q, ...overrides };
}

async function titles(q: string, overrides: Partial<IdeaFilters> = {}): Promise<string[]> {
  const result = await listOpenIdeas(filters(q, overrides), testDeps());
  return result.items.map((item) => item.title);
}

async function seed() {
  const owner = await createUser();
  await createIdeaWithTeam({
    ownerId: owner.id,
    title: "Invoice tracker for freelancers",
    problem: "Freelancers forget to chase unpaid work.",
    stack: ["react", "postgres"],
    weekendDate: SAT_1,
    roles: ["Frontend", "Designer"],
  });
  await createIdeaWithTeam({
    ownerId: owner.id,
    title: "Community helper",
    problem: "A Discord bot that answers the same five questions every day.",
    stack: ["go"],
    weekendDate: SAT_2,
    roles: ["Backend", "Writer"],
  });
  await createIdeaWithTeam({
    ownerId: owner.id,
    title: "Shared grocery list",
    problem: "Flatmates buy the same milk twice; an invoice-free shared list.",
    stack: ["next.js", "sqlite"],
    weekendDate: SAT_3,
    roles: ["Backend", "QA"],
  });
}

describe("listOpenIdeas with a search (q)", () => {
  it("matches a word in the title, case-insensitively", async () => {
    await seed();
    expect(await titles("TRACKER")).toEqual(["Invoice tracker for freelancers"]);
  });

  it("matches a word in the problem text", async () => {
    await seed();
    expect(await titles("discord")).toEqual(["Community helper"]);
  });

  it("matches the title or the problem of different ideas for the same word", async () => {
    await seed();
    expect(await titles("invoice")).toEqual(["Invoice tracker for freelancers", "Shared grocery list"]);
  });

  it("matches a stack tag whatever case the word is typed in", async () => {
    await seed();
    expect(await titles("go")).toEqual(["Community helper"]);
    expect(await titles("GO")).toEqual(["Community helper"]);
    expect(await titles("Next.JS")).toEqual(["Shared grocery list"]);
    expect(await titles("SQLite")).toEqual(["Shared grocery list"]);
  });

  it("requires every word to match, each word in any field (AND across words)", async () => {
    await seed();
    // "discord" is in the problem, "go" is a stack tag: both on the same idea.
    expect(await titles("discord GO")).toEqual(["Community helper"]);
    // "invoice" (title) and "react" (stack) on the first idea only; the third has invoice but not react.
    expect(await titles("invoice react")).toEqual(["Invoice tracker for freelancers"]);
    // Each word matches some idea, but no single idea has both.
    expect(await titles("discord react")).toEqual([]);
  });

  it("returns nothing when no idea matches", async () => {
    await seed();
    const result = await listOpenIdeas(filters("blockchain"), testDeps());
    expect(result).toEqual({ items: [], total: 0, page: 1, totalPages: 1, pageSize: IDEAS_PAGE_SIZE });
  });

  it("treats % and _ as plain characters, not wildcards", async () => {
    const owner = await createUser();
    await createIdeaWithTeam({ ownerId: owner.id, title: "Plain title here", problem: "Nothing special in this problem text at all.", weekendDate: SAT_1 });
    await createIdeaWithTeam({ ownerId: owner.id, title: "Save 100% of receipts", problem: "Uses snake_case names for every receipt field.", weekendDate: SAT_2 });
    expect(await titles("%")).toEqual(["Save 100% of receipts"]);
    expect(await titles("_")).toEqual(["Save 100% of receipts"]);
    expect(await titles("100%")).toEqual(["Save 100% of receipts"]);
    expect(await titles("snake_case")).toEqual(["Save 100% of receipts"]);
    // As wildcards these would match "Plain"; as plain text nothing contains them.
    expect(await titles("p_ain")).toEqual([]);
    expect(await titles("p%n")).toEqual([]);
    expect(await titles("\\")).toEqual([]);
  });

  it("ignores words beyond the fifth", async () => {
    await seed();
    // The sixth word would match nothing, but it is dropped.
    expect(await titles("invoice tracker for freelancers react zzzzzz")).toEqual(["Invoice tracker for freelancers"]);
  });

  describe("combined with the existing filters", () => {
    it("skill", async () => {
      await seed();
      expect(await titles("invoice", { skill: "react" })).toEqual(["Invoice tracker for freelancers"]);
      expect(await titles("invoice", { skill: "go" })).toEqual([]);
    });

    it("role (open slots only)", async () => {
      await seed();
      expect(await titles("invoice", { role: "qa" })).toEqual(["Shared grocery list"]);
      expect(await titles("invoice", { role: "writer" })).toEqual([]);
    });

    it("from and to", async () => {
      await seed();
      expect(await titles("invoice", { from: "2026-01-11" })).toEqual(["Shared grocery list"]);
      expect(await titles("invoice", { to: "2026-01-17" })).toEqual(["Invoice tracker for freelancers"]);
      expect(await titles("invoice", { from: "2026-01-11", to: "2026-01-23" })).toEqual([]);
    });
  });

  it("counts and paginates only the matches", async () => {
    const owner = await createUser();
    const matching = IDEAS_PAGE_SIZE + 2;
    for (let i = 0; i < matching; i++) {
      const date = new Date(SAT_1.getTime() + i * WEEK_MS);
      await createIdeaWithTeam({ ownerId: owner.id, title: `Kanban board ${String(i).padStart(2, "0")}`, weekendDate: date });
      await createIdeaWithTeam({ ownerId: owner.id, title: `Other thing ${String(i).padStart(2, "0")}`, weekendDate: date });
    }

    const page1 = await listOpenIdeas(filters("kanban"), testDeps());
    expect(page1).toMatchObject({ total: matching, totalPages: 2, page: 1 });
    expect(page1.items).toHaveLength(IDEAS_PAGE_SIZE);

    const page2 = await listOpenIdeas(filters("kanban", { page: 2 }), testDeps());
    expect(page2).toMatchObject({ total: matching, totalPages: 2, page: 2 });
    expect(page2.items.map((i) => i.title)).toEqual([`Kanban board ${IDEAS_PAGE_SIZE}`, `Kanban board ${IDEAS_PAGE_SIZE + 1}`]);

    const beyond = await listOpenIdeas(filters("kanban", { page: 9 }), testDeps());
    expect(beyond.page).toBe(2);
  });

  it("still applies the browse rule (D-017): started, shipped, full, closed and past ideas never match", async () => {
    const owner = await createUser();
    const [m1, m2, m3] = [await createUser(), await createUser(), await createUser()];
    const stack = ["rust"];
    await createIdeaWithTeam({ ownerId: owner.id, title: "Zebra forming", weekendDate: SAT_1, stack, roles: ["Backend"] });
    const started = await createIdeaWithTeam({ ownerId: owner.id, title: "Zebra started", weekendDate: SAT_1, stack, roles: ["Backend"] });
    await startTeam(started.team.id);
    const shipped = await createIdeaWithTeam({ ownerId: owner.id, title: "Zebra shipped", weekendDate: SAT_1, stack, roles: ["Backend"] });
    await startTeam(shipped.team.id);
    await createDemo({ teamId: shipped.team.id, submittedById: owner.id, markShipped: true });
    const full = await createIdeaWithTeam({ ownerId: owner.id, title: "Zebra full", weekendDate: SAT_1, stack, roles: ["A1", "B1", "C1"] });
    for (const [i, user] of [m1, m2, m3].entries()) {
      await addMember({ teamId: full.team.id, userId: user.id, roleSlotId: full.roleSlots[i].id });
    }
    await createIdeaWithTeam({ ownerId: owner.id, title: "Zebra closed", weekendDate: SAT_1, stack, status: "CLOSED" });
    await createIdeaWithTeam({ ownerId: owner.id, title: "Zebra past", weekendDate: new Date("2026-01-03T00:00:00.000Z"), stack });

    for (const q of ["zebra", "rust", "zebra rust"]) {
      const result = await listOpenIdeas(filters(q), testDeps());
      expect(result.items.map((i) => i.title)).toEqual(["Zebra forming"]);
      expect(result.total).toBe(1);
    }
  });
});
