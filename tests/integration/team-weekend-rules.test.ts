import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import {
  GOAL_LOCKED,
  WEEKEND_OVER,
  addTask,
  assignTask,
  postUpdate,
  toggleTask,
  updateTeamSettings,
} from "@/server/services/teams";
import { resetDb } from "../setup/reset-db";
import { addMember, createDemo, createIdeaWithTeam, createUser, startTeam, testDeps } from "../factories";

beforeEach(resetDb);

// TEST_NOW is Wed 2026-01-07; the factory's default weekend is Sat 2026-01-10.
const SATURDAY = new Date("2026-01-10T00:00:00.000Z");
const MONDAY_AFTER = new Date("2026-01-12T00:00:00.000Z");
const LAST_MS = new Date(MONDAY_AFTER.getTime() - 1);
const GOAL = "sign up and post their first idea";

async function setup() {
  const owner = await createUser();
  const member = await createUser();
  const { team, roleSlots } = await createIdeaWithTeam({ ownerId: owner.id, weekendDate: SATURDAY });
  await addMember({ teamId: team.id, userId: member.id, roleSlotId: roleSlots[0].id });
  const task = await db.task.create({ data: { teamId: team.id, title: "Existing", createdById: owner.id } });
  return { owner, member, team, task };
}

describe("goal lock after start", () => {
  it("the owner can change the goal while FORMING", async () => {
    const { owner, team } = await setup();
    const result = await updateTeamSettings(owner.id, { teamId: team.id, goal: GOAL }, testDeps());
    expect(result).toMatchObject({ ok: true, data: { goal: GOAL } });
  });

  it.each(["STARTED", "SHIPPED"] as const)("refuses a goal change once the team is %s and keeps the old goal", async (status) => {
    const { owner, team } = await setup();
    await startTeam(team.id, "the original plan");
    if (status === "SHIPPED") await createDemo({ teamId: team.id, submittedById: owner.id, markShipped: true });

    const result = await updateTeamSettings(owner.id, { teamId: team.id, goal: GOAL }, testDeps());
    expect(result).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION", message: GOAL_LOCKED } });
    expect((await db.team.findUniqueOrThrow({ where: { id: team.id } })).goal).toBe("the original plan");
  });

  it("a goal change in the same request as links refuses the whole request", async () => {
    const { owner, team } = await setup();
    await startTeam(team.id, "the original plan");
    const result = await updateTeamSettings(
      owner.id,
      { teamId: team.id, goal: GOAL, repoUrl: "https://github.com/acme/app" },
      testDeps(),
    );
    expect(result).toMatchObject({ ok: false, error: { code: "RULE_VIOLATION" } });
    expect((await db.team.findUniqueOrThrow({ where: { id: team.id } })).repoUrl).toBeNull();
  });

  it("repo and chat links stay editable by the owner after start and after the weekend", async () => {
    const { owner, team } = await setup();
    await startTeam(team.id);
    const links = { teamId: team.id, repoUrl: "https://github.com/acme/app", chatUrl: "https://discord.gg/abc" };
    expect(await updateTeamSettings(owner.id, links, testDeps())).toMatchObject({
      ok: true,
      data: { repoUrl: links.repoUrl, chatUrl: links.chatUrl },
    });
    const later = await updateTeamSettings(owner.id, { teamId: team.id, chatUrl: "" }, testDeps({ now: MONDAY_AFTER }));
    expect(later).toMatchObject({ ok: true, data: { chatUrl: null } });
  });
});

describe("tasks and updates after the weekend", () => {
  it.each(["FORMING", "STARTED", "SHIPPED"] as const)(
    "a %s team: every write is refused from Monday 00:00 UTC and nothing changes",
    async (status) => {
      const { owner, member, team, task } = await setup();
      if (status !== "FORMING") await startTeam(team.id);
      if (status === "SHIPPED") await createDemo({ teamId: team.id, submittedById: owner.id, markShipped: true });
      const deps = testDeps({ now: MONDAY_AFTER });
      const refused = { ok: false, error: { code: "RULE_VIOLATION", message: WEEKEND_OVER } };

      expect(await addTask(member.id, { teamId: team.id, title: "Late task" }, deps)).toMatchObject(refused);
      expect(await toggleTask(member.id, { teamId: team.id, taskId: task.id, done: true }, deps)).toMatchObject(refused);
      expect(await assignTask(member.id, { teamId: team.id, taskId: task.id, assigneeId: member.id }, deps)).toMatchObject(refused);
      expect(await postUpdate(owner.id, { teamId: team.id, body: "Late update" }, deps)).toMatchObject(refused);

      expect(await db.task.count()).toBe(1);
      expect(await db.task.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({ done: false, assigneeId: null });
      expect(await db.progressUpdate.count()).toBe(0);
    },
  );

  it("everything still works in the last millisecond of Sunday, shipped teams included", async () => {
    const { owner, member, team, task } = await setup();
    await startTeam(team.id);
    await createDemo({ teamId: team.id, submittedById: owner.id, markShipped: true });
    const deps = testDeps({ now: LAST_MS });

    expect(await addTask(member.id, { teamId: team.id, title: "Polish" }, deps)).toMatchObject({ ok: true });
    expect(await toggleTask(member.id, { teamId: team.id, taskId: task.id, done: true }, deps)).toMatchObject({ ok: true });
    expect(await assignTask(member.id, { teamId: team.id, taskId: task.id, assigneeId: owner.id }, deps)).toMatchObject({ ok: true });
    expect(await postUpdate(member.id, { teamId: team.id, body: "Shipped!" }, deps)).toMatchObject({ ok: true });
  });

  it("a non-member is still refused as a non-member after the weekend (no hint about timing)", async () => {
    const { team } = await setup();
    const stranger = await createUser();
    const result = await addTask(stranger.id, { teamId: team.id, title: "Nope" }, testDeps({ now: MONDAY_AFTER }));
    expect(result).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
  });
});
