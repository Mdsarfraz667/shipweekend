import { beforeEach, describe, expect, it } from "vitest";
import { getDemoById, isPublicDemo } from "@/server/queries/demos";
import { getIdeaDetail, ideaExists, isIdeaOwner } from "@/server/queries/ideas";
import { getTeamPage, teamExists } from "@/server/queries/teams";
import { resetDb } from "../setup/reset-db";
import { createDemo, createIdeaWithTeam, createUser, startTeam, testDeps } from "../factories";

beforeEach(resetDb);

/** The checks behind the HTTP 404 (D-027) must agree with the query of the page they guard. */
describe("existence checks that run before a page streams", () => {
  it("teamExists agrees with getTeamPage", async () => {
    const owner = await createUser();
    const { team } = await createIdeaWithTeam({ ownerId: owner.id });
    for (const [id, expected] of [[team.id, true], ["missing", false]] as const) {
      expect(await teamExists(id)).toBe(expected);
      expect((await getTeamPage(id, null, testDeps())) !== null).toBe(expected);
    }
  });

  it("ideaExists agrees with getIdeaDetail", async () => {
    const owner = await createUser();
    const { idea } = await createIdeaWithTeam({ ownerId: owner.id });
    for (const [id, expected] of [[idea.id, true], ["missing", false]] as const) {
      expect(await ideaExists(id)).toBe(expected);
      expect((await getIdeaDetail(id)) !== null).toBe(expected);
    }
  });

  it("isPublicDemo agrees with getDemoById: false for an unknown demo and for one that has not shipped", async () => {
    const owner = await createUser();
    const other = await createUser();
    const { team: shippedTeam } = await createIdeaWithTeam({ ownerId: owner.id });
    const { team: startedTeam } = await createIdeaWithTeam({ ownerId: other.id });
    await startTeam(shippedTeam.id);
    await startTeam(startedTeam.id);
    const shipped = await createDemo({ teamId: shippedTeam.id, submittedById: owner.id, markShipped: true });
    const hidden = await createDemo({ teamId: startedTeam.id, submittedById: other.id });
    for (const [id, expected] of [[shipped.id, true], [hidden.id, false], ["missing", false]] as const) {
      expect(await isPublicDemo(id)).toBe(expected);
      expect((await getDemoById(id)) !== null).toBe(expected);
    }
  });

  it("isIdeaOwner is true for the owner only, and gives an unknown idea and someone else's the same answer", async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const { idea } = await createIdeaWithTeam({ ownerId: owner.id });
    expect(await isIdeaOwner(idea.id, owner.id)).toBe(true);
    expect(await isIdeaOwner(idea.id, stranger.id)).toBe(false);
    expect(await isIdeaOwner("missing", owner.id)).toBe(false);
  });

  it.each([["a NUL byte", "\0"], ["300 characters", "a".repeat(300)], ["other characters", "a.b c"]])(
    "a malformed id (%s) is unknown everywhere, not a database error",
    async (_label, id) => {
      const checks = [teamExists(id), ideaExists(id), isPublicDemo(id), isIdeaOwner(id, "anyone")];
      expect(await Promise.all(checks)).toEqual([false, false, false, false]);
      const pages = [getTeamPage(id, null, testDeps()), getIdeaDetail(id), getDemoById(id)];
      expect(await Promise.all(pages)).toEqual([null, null, null]);
    },
  );
});
