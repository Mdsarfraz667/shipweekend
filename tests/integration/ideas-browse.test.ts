import { beforeEach, describe, expect, it } from "vitest";
import { IDEAS_PAGE_SIZE } from "@/config/ideas";
import { EMPTY_FILTERS, type IdeaFilters } from "@/lib/ideas-filters";
import { db } from "@/server/db";
import { listOpenIdeas } from "@/server/queries/ideas";
import { resetDb } from "../setup/reset-db";
import { addMember, createDemo, createIdeaWithTeam, createUser, startTeam, testDeps } from "../factories";

beforeEach(resetDb);

// TEST_NOW is Wednesday 2026-01-07.
const SAT_1 = new Date("2026-01-10T00:00:00.000Z");
const SAT_2 = new Date("2026-01-17T00:00:00.000Z");
const SAT_3 = new Date("2026-01-24T00:00:00.000Z");
const PAST_SAT = new Date("2026-01-03T00:00:00.000Z");

function filters(overrides: Partial<IdeaFilters> = {}): IdeaFilters {
  return { ...EMPTY_FILTERS, ...overrides };
}

async function titles(f: Partial<IdeaFilters> = {}): Promise<string[]> {
  const result = await listOpenIdeas(filters(f), testDeps());
  return result.items.map((item) => item.title);
}

async function seed() {
  const owner = await createUser();
  const member = await createUser();
  const a = await createIdeaWithTeam({ ownerId: owner.id, title: "A", weekendDate: SAT_1, stack: ["react", "postgres"], roles: ["Frontend Dev", "Designer"] });
  const b = await createIdeaWithTeam({ ownerId: owner.id, title: "B", weekendDate: SAT_2, stack: ["go"], roles: ["Backend", "Writer"] });
  const c = await createIdeaWithTeam({ ownerId: owner.id, title: "C", weekendDate: SAT_3, stack: ["react"], roles: ["Backend", "QA"] });
  await createIdeaWithTeam({ ownerId: owner.id, title: "Closed", weekendDate: SAT_1, stack: ["react"], status: "CLOSED" });
  await createIdeaWithTeam({ ownerId: owner.id, title: "Past", weekendDate: PAST_SAT, stack: ["react"] });
  // B's Backend slot is filled (Writer is still open): a role=backend search must not return B.
  await addMember({ teamId: b.team.id, userId: member.id, roleSlotId: b.roleSlots[0].id });
  return { a, b, c };
}

describe("listOpenIdeas", () => {
  it("lists open, upcoming ideas soonest first and excludes closed and past ones", async () => {
    await seed();
    expect(await titles()).toEqual(["A", "B", "C"]);
  });

  it("orders ideas on the same weekend newest first", async () => {
    const owner = await createUser();
    const older = await createIdeaWithTeam({ ownerId: owner.id, title: "Older", weekendDate: SAT_1 });
    await db.idea.update({ where: { id: older.idea.id }, data: { createdAt: new Date("2025-12-01T00:00:00Z") } });
    await createIdeaWithTeam({ ownerId: owner.id, title: "Newer", weekendDate: SAT_1 });
    expect(await titles()).toEqual(["Newer", "Older"]);
  });

  it("includes an idea whose weekend is today", async () => {
    const owner = await createUser();
    await createIdeaWithTeam({ ownerId: owner.id, title: "Today", weekendDate: SAT_1 });
    const result = await listOpenIdeas(filters(), testDeps({ now: new Date("2026-01-10T20:00:00Z") }));
    expect(result.items.map((i) => i.title)).toEqual(["Today"]);
  });

  it("filters by skill (exact tag)", async () => {
    await seed();
    expect(await titles({ skill: "react" })).toEqual(["A", "C"]);
    expect(await titles({ skill: "reac" })).toEqual([]);
  });

  it("filters by role: case-insensitive contains on open slots only", async () => {
    await seed();
    expect(await titles({ role: "backend" })).toEqual(["C"]);
    expect(await titles({ role: "FRONTEND" })).toEqual(["A"]);
    expect(await titles({ role: "dev" })).toEqual(["A"]);
  });

  it("treats LIKE wildcards in the role filter as plain text", async () => {
    await seed();
    expect(await titles({ role: "%" })).toEqual([]);
    expect(await titles({ role: "_" })).toEqual([]);
  });

  it("filters by from and to (inclusive)", async () => {
    await seed();
    expect(await titles({ from: "2026-01-17" })).toEqual(["B", "C"]);
    expect(await titles({ to: "2026-01-17" })).toEqual(["A", "B"]);
    expect(await titles({ from: "2026-01-11", to: "2026-01-23" })).toEqual(["B"]);
  });

  it("never shows past weekends even when `from` is in the past", async () => {
    await seed();
    expect(await titles({ from: "2025-12-01" })).toEqual(["A", "B", "C"]);
  });

  it("combines all filters", async () => {
    await seed();
    expect(await titles({ skill: "react", role: "qa", from: "2026-01-11", to: "2026-01-31" })).toEqual(["C"]);
    expect(await titles({ skill: "react", role: "qa", to: "2026-01-17" })).toEqual([]);
  });

  it("returns card data: open roles and member count", async () => {
    const { b } = await seed();
    const result = await listOpenIdeas(filters({ skill: "go" }), testDeps());
    expect(result.items).toEqual([
      expect.objectContaining({ id: b.idea.id, openRoles: ["Writer"], memberCount: 2, stack: ["go"] }),
    ]);
  });

  it("returns an empty page for no matches", async () => {
    await seed();
    const result = await listOpenIdeas(filters({ skill: "cobol" }), testDeps());
    expect(result).toEqual({ items: [], total: 0, page: 1, totalPages: 1, pageSize: IDEAS_PAGE_SIZE });
  });

  it("paginates and clamps a page beyond the end to the last page", async () => {
    const owner = await createUser();
    const count = IDEAS_PAGE_SIZE + 3;
    for (let i = 0; i < count; i++) {
      const date = new Date(SAT_1.getTime() + i * 7 * 24 * 60 * 60 * 1000);
      await createIdeaWithTeam({ ownerId: owner.id, title: `Idea ${String(i).padStart(2, "0")}`, weekendDate: date });
    }

    const page2 = await listOpenIdeas(filters({ page: 2 }), testDeps());
    expect(page2).toMatchObject({ total: count, totalPages: 2, page: 2 });
    expect(page2.items.map((i) => i.title)).toEqual(
      Array.from({ length: 3 }, (_, k) => `Idea ${String(IDEAS_PAGE_SIZE + k).padStart(2, "0")}`),
    );

    const beyond = await listOpenIdeas(filters({ page: 99 }), testDeps());
    expect(beyond.page).toBe(2);
    expect(beyond.items).toHaveLength(3);
  });

  describe("only ideas still looking for teammates", () => {
    async function seedStates() {
      const owner = await createUser();
      const [m1, m2, m3] = [await createUser(), await createUser(), await createUser()];
      await createIdeaWithTeam({ ownerId: owner.id, title: "Forming", weekendDate: SAT_1, stack: ["rust"], roles: ["Backend"] });
      const started = await createIdeaWithTeam({ ownerId: owner.id, title: "Started", weekendDate: SAT_1, stack: ["rust"], roles: ["Backend", "QA"] });
      await startTeam(started.team.id);
      const shipped = await createIdeaWithTeam({ ownerId: owner.id, title: "Shipped", weekendDate: SAT_1, stack: ["rust"], roles: ["Backend"] });
      await startTeam(shipped.team.id);
      await createDemo({ teamId: shipped.team.id, submittedById: owner.id, markShipped: true });
      const full = await createIdeaWithTeam({ ownerId: owner.id, title: "Full", weekendDate: SAT_1, stack: ["rust"], roles: ["Backend", "QA", "Design"] });
      for (const [i, user] of [m1, m2, m3].entries()) {
        await addMember({ teamId: full.team.id, userId: user.id, roleSlotId: full.roleSlots[i].id });
      }
    }

    it("excludes started, shipped and full teams from the list and the count", async () => {
      await seedStates();
      const result = await listOpenIdeas(filters(), testDeps());
      expect(result.items.map((i) => i.title)).toEqual(["Forming"]);
      expect(result).toMatchObject({ total: 1, totalPages: 1, page: 1 });
    });

    it("applies the same rule under filters (skill and role)", async () => {
      await seedStates();
      expect(await titles({ skill: "rust" })).toEqual(["Forming"]);
      expect(await titles({ role: "qa" })).toEqual([]);
      expect(await titles({ role: "backend" })).toEqual(["Forming"]);
    });

    it("counts and paginates only listable ideas", async () => {
      const owner = await createUser();
      const count = IDEAS_PAGE_SIZE + 1;
      for (let i = 0; i < count; i++) {
        const date = new Date(SAT_1.getTime() + i * 7 * 24 * 60 * 60 * 1000);
        const created = await createIdeaWithTeam({ ownerId: owner.id, title: `Idea ${String(i).padStart(2, "0")}`, weekendDate: date });
        // Every other idea has started: it must not count towards total or pages.
        if (i % 2 === 1) await startTeam(created.team.id);
      }
      const listable = Math.ceil(count / 2);
      const result = await listOpenIdeas(filters(), testDeps());
      expect(result).toMatchObject({ total: listable, totalPages: Math.max(1, Math.ceil(listable / IDEAS_PAGE_SIZE)), page: 1 });
      expect(result.items.every((item) => Number(item.title.slice(-2)) % 2 === 0)).toBe(true);
    });
  });
});
