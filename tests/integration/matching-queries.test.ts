import { beforeEach, describe, expect, it } from "vitest";
import type { IdeaFilters } from "@/lib/ideas-filters";
import { listOpenIdeas } from "@/server/queries/ideas";
import { getBrowseFits, getIdeaFits, getRequesterFits } from "@/server/queries/matching";
import { resetDb } from "../setup/reset-db";
import {
  TEST_NOW,
  addMember,
  createIdeaWithTeam,
  createJoinRequest,
  createUser,
  startTeam,
  testDeps,
} from "../factories";

beforeEach(resetDb);

const PROFILE = {
  skills: ["go", "postgres"],
  experienceLevel: "ADVANCED" as const,
  timezone: "Europe/Lisbon",
  availability: "FULL_WEEKEND" as const,
};

function completedUser(overrides: Parameters<typeof createUser>[0] = {}) {
  return createUser({ ...PROFILE, profileCompletedAt: TEST_NOW, ...overrides });
}

async function ownerWithIdea(roles = ["Frontend", "Backend"]) {
  const owner = await completedUser({
    email: "owner-private@example.com",
    experienceLevel: "EXPERT",
    timezone: "Europe/Berlin",
    skills: ["typescript"],
  });
  const created = await createIdeaWithTeam({ ownerId: owner.id, roles, stack: ["go", "postgres", "react"] });
  return { owner, ...created };
}

const filters: IdeaFilters = { q: null, skill: null, role: null, from: null, to: null, page: 1 };

/** Fails when any private value appears anywhere in the serialized result. */
function expectNoPrivateData(result: unknown, privateValues: string[]) {
  const json = JSON.stringify(result);
  for (const value of privateValues) expect(json).not.toContain(value);
  for (const field of ["email", "gateMergedPrs", "gateContributions", "githubCreatedAt", "gateStatus", "token", "ownerId", "userId"]) {
    expect(json).not.toContain(field);
  }
}

describe("getBrowseFits", () => {
  it("computes nothing for a signed-out visitor", async () => {
    await ownerWithIdea();
    const page = await listOpenIdeas(filters, testDeps());
    expect(await getBrowseFits(null, page.items)).toEqual({ status: "signed-out" });
  });

  it("says the profile is incomplete for a viewer without profileCompletedAt", async () => {
    await ownerWithIdea();
    const viewer = await createUser({ ...PROFILE });
    const page = await listOpenIdeas(filters, testDeps());
    expect(await getBrowseFits(viewer.id, page.items)).toEqual({ status: "incomplete" });
  });

  it("returns the best open role per idea for a viewer with a completed profile", async () => {
    const { owner, idea } = await ownerWithIdea();
    const viewer = await completedUser({ email: "viewer-private@example.com" });
    const page = await listOpenIdeas(filters, testDeps());

    const fits = await getBrowseFits(viewer.id, page.items);

    expect(fits.status).toBe("ready");
    if (fits.status !== "ready") return;
    // Go + PostgreSQL: 2 of 3 stack technologies and Backend skills; Lisbon–Berlin 12 h.
    expect(fits.byIdea[idea.id]).toMatchObject({ role: "Frontend", label: "STRONG", headline: "Strong fit for Frontend" });
    expectNoPrivateData(fits, [owner.id, viewer.id, "owner-private@example.com", "viewer-private@example.com"]);
  });

  it("returns no fit for the viewer's own idea or a team they are on, and keeps list order", async () => {
    const viewer = await completedUser();
    const own = await createIdeaWithTeam({ ownerId: viewer.id, roles: ["Backend"] });
    const { team, roleSlots, idea: joined } = await ownerWithIdea(["Frontend", "Backend"]);
    await addMember({ teamId: team.id, userId: viewer.id, roleSlotId: roleSlots[0]!.id });
    const page = await listOpenIdeas(filters, testDeps());

    const fits = await getBrowseFits(viewer.id, page.items);

    expect(fits).toEqual({ status: "ready", byIdea: { [own.idea.id]: null, [joined.id]: null } });
    expect(page.items.map((item) => item.id)).toEqual((await listOpenIdeas(filters, testDeps())).items.map((i) => i.id));
  });
});

describe("getIdeaFits", () => {
  it("computes nothing for a signed-out visitor", async () => {
    const { idea } = await ownerWithIdea();
    expect(await getIdeaFits(idea.id, null)).toEqual({ status: "signed-out" });
  });

  it("is incomplete without a completed profile", async () => {
    const { idea } = await ownerWithIdea();
    const viewer = await createUser({ ...PROFILE });
    expect(await getIdeaFits(idea.id, viewer.id)).toEqual({ status: "incomplete" });
  });

  it("returns one fit per open role, in slot order, without filled roles", async () => {
    const { owner, idea, team, roleSlots } = await ownerWithIdea(["Frontend", "Backend", "Designer"]);
    const member = await createUser();
    await addMember({ teamId: team.id, userId: member.id, roleSlotId: roleSlots[0]!.id });
    const viewer = await completedUser();

    const fits = await getIdeaFits(idea.id, viewer.id);

    expect(fits.status).toBe("ready");
    if (fits.status !== "ready") return;
    expect(fits.roles.map((fit) => fit.role)).toEqual(["Backend", "Designer"]);
    expect(fits.roles[0]?.reasons.map((r) => r.sentence)).toEqual([
      "You know 2 of the 3 stack technologies: Go, PostgreSQL. Missing: React.",
      "For the Backend role you bring: Go, PostgreSQL.",
      "Advanced; the owner is Expert.",
      "12 hours of shared daytime with the owner (Europe/Berlin).",
    ]);
    expectNoPrivateData(fits, [owner.id, viewer.id, member.id, "owner-private@example.com"]);
  });

  it("is not applicable for the owner, a member, or an idea that does not take requests", async () => {
    const { owner, idea, team, roleSlots } = await ownerWithIdea();
    const member = await completedUser();
    await addMember({ teamId: team.id, userId: member.id, roleSlotId: roleSlots[0]!.id });
    expect(await getIdeaFits(idea.id, owner.id)).toEqual({ status: "not-applicable" });
    expect(await getIdeaFits(idea.id, member.id)).toEqual({ status: "not-applicable" });

    const viewer = await completedUser();
    await startTeam(team.id);
    expect(await getIdeaFits(idea.id, viewer.id)).toEqual({ status: "not-applicable" });
    expect(await getIdeaFits("missing", viewer.id)).toEqual({ status: "not-applicable" });
  });
});

describe("getRequesterFits", () => {
  it("returns fit for pending requests to the owner only, worded for the owner", async () => {
    const { owner, idea, roleSlots } = await ownerWithIdea();
    const pending = await completedUser({ email: "pending-private@example.com", timezone: "America/New_York" });
    const declined = await completedUser();
    const pendingRequest = await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[1]!.id, userId: pending.id });
    await createJoinRequest({
      ideaId: idea.id,
      roleSlotId: roleSlots[0]!.id,
      userId: declined.id,
      status: "DECLINED",
      decidedAt: TEST_NOW,
    });

    const fits = await getRequesterFits(idea.id, owner.id);

    expect(Object.keys(fits ?? {})).toEqual([pendingRequest.id]);
    const fit = fits?.[pendingRequest.id];
    expect(fit?.headline).toBe("Strong fit for Backend");
    expect(fit?.reasons.map((r) => r.sentence)).toEqual([
      "Knows 2 of the 3 stack technologies: Go, PostgreSQL. Missing: React.",
      "For the Backend role they bring: Go, PostgreSQL.",
      "Advanced; you are Expert.",
      "7 hours of shared daytime with you; they are in America/New_York.",
    ]);
    expectNoPrivateData(fits, [owner.id, pending.id, declined.id, "pending-private@example.com", "owner-private@example.com"]);
  });

  it("returns null for anyone but the owner", async () => {
    const { idea, roleSlots } = await ownerWithIdea();
    const requester = await completedUser();
    const other = await completedUser();
    await createJoinRequest({ ideaId: idea.id, roleSlotId: roleSlots[0]!.id, userId: requester.id });
    expect(await getRequesterFits(idea.id, other.id)).toBeNull();
    expect(await getRequesterFits(idea.id, requester.id)).toBeNull();
    expect(await getRequesterFits("missing", other.id)).toBeNull();
  });
});
