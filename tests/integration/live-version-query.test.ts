import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { getTeamLiveVersion } from "@/server/queries/live";
import { acceptRequest } from "@/server/services/join-requests";
import { recordRepoEvent } from "@/server/services/repo-events";
import { addTask, assignTask, postUpdate, startTeam, toggleTask, updateTeamSettings } from "@/server/services/teams";
import { resetDb } from "../setup/reset-db";
import {
  addMember,
  createDemo,
  createIdeaWithTeam,
  createJoinRequest,
  createUser,
  startTeam as startTeamRow,
  testDeps,
} from "../factories";

// F-17: the version must change after every kind of write the team page shows.

beforeEach(resetDb);

const deps = testDeps();
const REPO = "https://github.com/acme/live-app";

async function setup() {
  const owner = await createUser();
  const member = await createUser();
  const joiner = await createUser();
  const a = await createIdeaWithTeam({ ownerId: owner.id, roles: ["Frontend", "Backend"] });
  await addMember({ teamId: a.team.id, userId: member.id, roleSlotId: a.roleSlots[0].id });
  const otherOwner = await createUser();
  const b = await createIdeaWithTeam({ ownerId: otherOwner.id });
  return { owner, member, joiner, idea: a.idea, slots: a.roleSlots, teamId: a.team.id, otherTeamId: b.team.id };
}

async function version(teamId: string): Promise<string> {
  const value = await getTeamLiveVersion(teamId);
  if (value === null) throw new Error("expected a version");
  return value;
}

/** Runs `write` and returns [before, after]. */
async function around(teamId: string, write: () => Promise<unknown>): Promise<[string, string]> {
  const before = await version(teamId);
  await write();
  return [before, await version(teamId)];
}

describe("getTeamLiveVersion", () => {
  it("returns null for an unknown team", async () => {
    expect(await getTeamLiveVersion("no-such-team")).toBeNull();
  });

  it("is the same when nothing changed", async () => {
    const { teamId } = await setup();
    expect(await version(teamId)).toBe(await version(teamId));
  });

  it("changes when a task is added", async () => {
    const { owner, teamId } = await setup();
    const [before, after] = await around(teamId, () => addTask(owner.id, { teamId, title: "Set up auth", assigneeId: null }, deps));
    expect(after).not.toBe(before);
  });

  it("changes when a task is ticked and when it is unticked", async () => {
    const { owner, teamId } = await setup();
    const added = await addTask(owner.id, { teamId, title: "Set up auth", assigneeId: null }, deps);
    if (!added.ok) throw new Error("addTask failed");
    const { taskId } = added.data;
    const [b1, a1] = await around(teamId, () => toggleTask(owner.id, { teamId, taskId, done: true }, deps));
    expect(a1).not.toBe(b1);
    const [b2, a2] = await around(teamId, () => toggleTask(owner.id, { teamId, taskId, done: false }, deps));
    expect(a2).not.toBe(b2);
  });

  it("changes when a task is assigned and reassigned", async () => {
    const { owner, member, teamId } = await setup();
    const added = await addTask(owner.id, { teamId, title: "Set up auth", assigneeId: owner.id }, deps);
    if (!added.ok) throw new Error("addTask failed");
    const { taskId } = added.data;
    const [before, after] = await around(teamId, () => assignTask(owner.id, { teamId, taskId, assigneeId: member.id }, deps));
    expect(after).not.toBe(before);
  });

  it("changes when an update is posted", async () => {
    const { member, teamId } = await setup();
    const [before, after] = await around(teamId, () => postUpdate(member.id, { teamId, body: "Auth works." }, deps));
    expect(after).not.toBe(before);
  });

  it("changes when a join request is accepted", async () => {
    const { owner, joiner, idea, slots, teamId } = await setup();
    const request = await createJoinRequest({ ideaId: idea.id, roleSlotId: slots[1].id, userId: joiner.id });
    const [before, after] = await around(teamId, async () => {
      const result = await acceptRequest(owner.id, request.id, deps);
      if (!result.ok) throw new Error(`accept failed: ${result.error.message}`);
    });
    expect(after).not.toBe(before);
  });

  it("changes when the team starts", async () => {
    const { owner, teamId } = await setup();
    await db.team.update({ where: { id: teamId }, data: { goal: "post their first idea" } });
    const [before, after] = await around(teamId, async () => {
      const result = await startTeam(owner.id, { teamId }, deps);
      if (!result.ok) throw new Error("start failed");
    });
    expect(after).not.toBe(before);
  });

  it("changes when the demo is submitted and when it is edited", async () => {
    const { owner, teamId } = await setup();
    await startTeamRow(teamId);
    const [b1, a1] = await around(teamId, () => createDemo({ teamId, submittedById: owner.id, markShipped: true }));
    expect(a1).not.toBe(b1);
    const [b2, a2] = await around(teamId, () =>
      db.demo.update({ where: { teamId }, data: { description: "Edited after the first submit." } }),
    );
    expect(a2).not.toBe(b2);
  });

  it("changes when repo activity arrives", async () => {
    const { teamId } = await setup();
    await startTeamRow(teamId);
    await db.team.update({ where: { id: teamId }, data: { repoUrl: REPO } });
    const [before, after] = await around(teamId, async () => {
      const result = await recordRepoEvent(
        {
          teamId,
          deliveryId: randomUUID(),
          repoUrl: REPO,
          event: {
            type: "PUSH",
            actorLogin: "ana-dev",
            branch: "main",
            commitCount: 1,
            commitMessage: "Add clock",
            prNumber: null,
            prTitle: null,
            url: null,
          },
        },
        deps,
      );
      if (!result.ok || result.data.status !== "recorded") throw new Error("repo event not recorded");
    });
    expect(after).not.toBe(before);
  });

  it("changes when a link changes, including the private chat link", async () => {
    const { owner, teamId } = await setup();
    const [b1, a1] = await around(teamId, () => updateTeamSettings(owner.id, { teamId, repoUrl: REPO }, deps));
    expect(a1).not.toBe(b1);
    const [b2, a2] = await around(teamId, () =>
      updateTeamSettings(owner.id, { teamId, chatUrl: "https://discord.gg/private-room" }, deps),
    );
    expect(a2).not.toBe(b2);
  });

  it("does not change when another team changes", async () => {
    const { teamId, otherTeamId } = await setup();
    const otherOwner = await db.teamMember.findFirstOrThrow({ where: { teamId: otherTeamId, isOwner: true } });
    const [before, after] = await around(teamId, () =>
      addTask(otherOwner.userId, { teamId: otherTeamId, title: "Someone else's task", assigneeId: null }, deps),
    );
    expect(after).toBe(before);
  });
});
