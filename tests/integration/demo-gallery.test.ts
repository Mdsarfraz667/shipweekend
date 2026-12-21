import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { getDemoById, getDemoGallery, getShippedProjectsForUser, getTeamDemoContext } from "@/server/queries/demos";
import { resetDb } from "../setup/reset-db";
import { addMember, createDemo, createIdeaWithTeam, createUser, startTeam } from "../factories";

beforeEach(resetDb);

/** A SHIPPED team with a demo. Owner + one slot member ("Frontend"). */
async function shippedDemo(title: string, createdAt?: Date) {
  const owner = await createUser({ email: `${title.replace(/\W/g, "")}-owner@example.com` });
  const member = await createUser({ email: `${title.replace(/\W/g, "")}-member@example.com` });
  const { team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id, title, roles: ["Frontend", "Backend"] });
  await addMember({ teamId: team.id, userId: member.id, roleSlotId: roleSlots[0].id });
  await startTeam(team.id);
  const demo = await createDemo({ teamId: team.id, submittedById: owner.id, markShipped: true });
  if (createdAt) await db.demo.update({ where: { id: demo.id }, data: { createdAt } });
  return { owner, member, team, demo };
}

const day = (n: number) => new Date(Date.UTC(2026, 0, n, 12));

describe("getDemoGallery", () => {
  it("returns an empty page when nothing has shipped", async () => {
    expect(await getDemoGallery(1)).toEqual({ items: [], page: 1, pageSize: 12, total: 0, totalPages: 1 });
  });

  it("lists only SHIPPED teams with a demo", async () => {
    const shipped = await shippedDemo("Shipped one");
    const owner = await createUser();
    const started = await createIdeaWithTeam({ ownerId: owner.id, title: "Started no demo" });
    await startTeam(started.team.id);
    await createIdeaWithTeam({ ownerId: owner.id, title: "Still forming" });
    // A demo row on a team that is not SHIPPED (only possible via direct writes) stays hidden.
    const odd = await createIdeaWithTeam({ ownerId: owner.id, title: "Started with demo row" });
    await startTeam(odd.team.id);
    await createDemo({ teamId: odd.team.id, submittedById: owner.id });

    const gallery = await getDemoGallery(1);
    expect(gallery.items.map((d) => d.title)).toEqual(["Shipped one"]);
    expect(gallery.total).toBe(1);
    expect(gallery.items[0]).toMatchObject({ id: shipped.demo.id, teamId: shipped.team.id });
  });

  it("orders newest first and paginates", async () => {
    await shippedDemo("Oldest", day(1));
    await shippedDemo("Middle", day(2));
    await shippedDemo("Newest", day(3));

    const first = await getDemoGallery(1, 2);
    expect(first.items.map((d) => d.title)).toEqual(["Newest", "Middle"]);
    expect(first).toMatchObject({ page: 1, pageSize: 2, total: 3, totalPages: 2 });

    const second = await getDemoGallery(2, 2);
    expect(second.items.map((d) => d.title)).toEqual(["Oldest"]);

    const beyond = await getDemoGallery(5, 2);
    expect(beyond).toMatchObject({ items: [], total: 3, totalPages: 2 });
  });

  it("treats an invalid page number as page 1", async () => {
    await shippedDemo("Only");
    expect((await getDemoGallery(0)).page).toBe(1);
    expect((await getDemoGallery(-3)).items).toHaveLength(1);
    expect((await getDemoGallery(Number.NaN)).page).toBe(1);
  });

  it("includes members with roles (owner first) and never an email", async () => {
    const { owner, member } = await shippedDemo("Roles");
    const [item] = (await getDemoGallery(1)).items;
    expect(item.members).toEqual([
      { username: owner.username, name: owner.name, image: null, role: "Owner" },
      { username: member.username, name: member.name, image: null, role: "Frontend" },
    ]);
    expect(JSON.stringify(item)).not.toContain("@example.com");
    expect(JSON.stringify(item)).not.toMatch(/email|gate/i);
  });
});

describe("getDemoById", () => {
  it("returns a shipped demo with full description and weekend", async () => {
    const { demo, team } = await shippedDemo("Detail");
    const found = await getDemoById(demo.id);
    expect(found).toMatchObject({ id: demo.id, teamId: team.id, title: "Detail", description: demo.description });
    expect(found?.weekendDate).toBeInstanceOf(Date);
  });

  it("returns null for an unknown id or a team that has not shipped", async () => {
    expect(await getDemoById("missing")).toBeNull();
    const owner = await createUser();
    const { team } = await createIdeaWithTeam({ ownerId: owner.id });
    await startTeam(team.id);
    const hidden = await createDemo({ teamId: team.id, submittedById: owner.id });
    expect(await getDemoById(hidden.id)).toBeNull();
  });
});

describe("getShippedProjectsForUser", () => {
  it("returns the owner's projects with role Owner and the slot member's with their slot name", async () => {
    const a = await shippedDemo("Project A", day(1));
    const b = await shippedDemo("Project B", day(2));
    // The owner of A is also the Backend member of B.
    const backend = await db.roleSlot.findFirstOrThrow({ where: { idea: { title: "Project B" }, name: "Backend" } });
    await addMember({ teamId: b.team.id, userId: a.owner.id, roleSlotId: backend.id });
    await db.team.update({ where: { id: b.team.id }, data: { shippedAt: day(2) } });
    await db.team.update({ where: { id: a.team.id }, data: { shippedAt: day(1) } });

    const ownerProjects = await getShippedProjectsForUser(a.owner.id);
    expect(ownerProjects.map((p) => [p.title, p.role])).toEqual([
      ["Project B", "Backend"],
      ["Project A", "Owner"],
    ]);
    expect(ownerProjects[1]).toMatchObject({ demoId: a.demo.id, teamId: a.team.id, liveUrl: a.demo.liveUrl });

    const memberProjects = await getShippedProjectsForUser(a.member.id);
    expect(memberProjects.map((p) => [p.title, p.role])).toEqual([["Project A", "Frontend"]]);
    expect(JSON.stringify(ownerProjects)).not.toMatch(/email|@example\.com/i);
  });

  it("returns nothing for a non-member and ignores teams that have not shipped", async () => {
    await shippedDemo("Someone else's");
    const outsider = await createUser();
    expect(await getShippedProjectsForUser(outsider.id)).toEqual([]);

    const { team } = await createIdeaWithTeam({ ownerId: outsider.id });
    await startTeam(team.id);
    expect(await getShippedProjectsForUser(outsider.id)).toEqual([]);
  });
});

describe("getTeamDemoContext", () => {
  it("reports membership, status and demo", async () => {
    const { owner, team, demo } = await shippedDemo("Context");
    const outsider = await createUser();
    expect(await getTeamDemoContext(team.id, owner.id)).toMatchObject({ isMember: true, status: "SHIPPED", demo: { id: demo.id } });
    expect(await getTeamDemoContext(team.id, outsider.id)).toMatchObject({ isMember: false });
    expect(await getTeamDemoContext(team.id, null)).toMatchObject({ isMember: false });
    expect(await getTeamDemoContext("missing", owner.id)).toBeNull();
  });
});
