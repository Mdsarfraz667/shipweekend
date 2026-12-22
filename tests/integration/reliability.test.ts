import { beforeEach, describe, expect, it } from "vitest";
import { addUtcDays } from "@/lib/dates";
import { getReliabilityForUser } from "@/server/queries/participation";
import { confirmParticipation } from "@/server/services/participation";
import { resetDb } from "../setup/reset-db";
import { addMember, createIdeaWithTeam, createUser, startTeam, testDeps } from "../factories";

beforeEach(resetDb);

const SAT1 = new Date("2026-01-10T00:00:00.000Z");
const LATER = new Date("2026-03-01T12:00:00.000Z");
const deps = () => testDeps({ now: LATER });

type User = Awaited<ReturnType<typeof createUser>>;

/** A started team on `weekendDate` with `subject` + `others` as members. */
async function teamWith(subject: User, others: User[], weekendDate: Date) {
  const { team } = await createIdeaWithTeam({ ownerId: subject.id, weekendDate, roles: others.map((_, i) => `R${i}`) });
  for (const other of others) await addMember({ teamId: team.id, userId: other.id });
  await startTeam(team.id);
  return team;
}

async function vote(confirmer: User, teamId: string, subject: User, tookPart: boolean) {
  const result = await confirmParticipation(confirmer.id, { teamId, subjectId: subject.id, tookPart }, deps());
  expect(result.ok).toBe(true);
}

describe("getReliabilityForUser (real rows)", () => {
  it("a user with no confirmations → NOT_ENOUGH_DATA", async () => {
    const user = await createUser();
    expect(await getReliabilityForUser(user.id, deps())).toEqual({ status: "NOT_ENOUGH_DATA" });
  });

  it("one clean team: two teammates say yes → 75", async () => {
    // (1 + 2) / (2 + 2) = 0.75 → 75
    const [a, c, d] = [await createUser(), await createUser(), await createUser()];
    const team = await teamWith(a, [c, d], SAT1);
    await vote(c, team.id, a, true);
    await vote(d, team.id, a, true);
    expect(await getReliabilityForUser(a.id, deps())).toMatchObject({
      status: "SCORED",
      score: 75,
      teamsCounted: 1,
      votesCounted: 2,
    });
    // Votes a cast about others do not affect a's score; c has only one voter (a) → not enough data.
    await vote(a, team.id, c, true);
    expect(await getReliabilityForUser(c.id, deps())).toEqual({ status: "NOT_ENOUGH_DATA" });
  });

  it("two friends alone on 2-person teams, three weekends running → NOT_ENOUGH_DATA", async () => {
    const [a, b] = [await createUser(), await createUser()];
    for (let week = 0; week < 3; week += 1) {
      const team = await teamWith(a, [b], addUtcDays(SAT1, 7 * week));
      await vote(b, team.id, a, true);
      await vote(a, team.id, b, true);
    }
    expect(await getReliabilityForUser(a.id, deps())).toEqual({ status: "NOT_ENOUGH_DATA" });
    expect(await getReliabilityForUser(b.id, deps())).toEqual({ status: "NOT_ENOUGH_DATA" });
  });

  it("repeat friend says yes on three teams, a new teammate says no each time → 41", async () => {
    // Weights: friend 1, 1/2, 1/3; strangers 1 each.
    // (1 + 11/6) / (2 + 11/6 + 3) = (17/6) / (41/6) = 17/41 = 0.4146… → 41
    const [a, friend] = [await createUser(), await createUser()];
    for (let week = 0; week < 3; week += 1) {
      const stranger = await createUser();
      const team = await teamWith(a, [friend, stranger], addUtcDays(SAT1, 7 * week));
      await vote(friend, team.id, a, true);
      await vote(stranger, team.id, a, false);
    }
    expect(await getReliabilityForUser(a.id, deps())).toMatchObject({
      status: "SCORED",
      score: 41,
      teamsCounted: 3,
      votesCounted: 6,
      explanation: { tookPartVotes: 3, didNotTakePartVotes: 3, repeatVotes: 2 },
    });
  });
});
