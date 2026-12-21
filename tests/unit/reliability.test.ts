import { describe, expect, it } from "vitest";
import { RELIABILITY } from "@/config/reliability";
import {
  computeReliability,
  type ReliabilityInput,
  type ReliabilityTeam,
  type ReliabilityVote,
} from "@/lib/reliability";

// Weekends: Saturdays in early 2026. NOW is long after all of them.
const SAT1 = new Date("2026-01-10T00:00:00.000Z");
const SAT2 = new Date("2026-01-17T00:00:00.000Z");
const SAT3 = new Date("2026-01-24T00:00:00.000Z");
const NOW = new Date("2026-03-01T12:00:00.000Z");

function team(teamId: string, weekendDate: Date, status: ReliabilityTeam["status"] = "SHIPPED"): ReliabilityTeam {
  return { teamId, weekendDate, status };
}

function vote(teamId: string, confirmerId: string, tookPart = true): ReliabilityVote {
  return { teamId, confirmerId, tookPart };
}

function score(input: Partial<ReliabilityInput> & Pick<ReliabilityInput, "votes" | "teams">) {
  return computeReliability({ now: NOW, ...input });
}

describe("computeReliability", () => {
  it("uses the documented constants", () => {
    expect(RELIABILITY).toEqual({ minDistinctVotersPerTeam: 2, priorVotes: 2, priorYes: 1 });
  });

  it("no votes → NOT_ENOUGH_DATA", () => {
    expect(score({ votes: [], teams: [] })).toEqual({ status: "NOT_ENOUGH_DATA" });
  });

  it("one clean team: two teammates say yes → 75", () => {
    // (1 + 2) / (2 + 2) = 3/4 = 0.75 → 75
    const result = score({ teams: [team("t1", SAT1)], votes: [vote("t1", "c"), vote("t1", "d")] });
    expect(result).toEqual({
      status: "SCORED",
      score: 75,
      teamsCounted: 1,
      votesCounted: 2,
      explanation: {
        tookPartVotes: 2,
        didNotTakePartVotes: 0,
        repeatVotes: 0,
        weightedTookPart: 2,
        weightedTotal: 2,
        priorYes: 1,
        priorVotes: 2,
      },
    });
  });

  it("one clean team of four: three yes → 80", () => {
    // (1 + 3) / (2 + 3) = 4/5 → 80
    const result = score({
      teams: [team("t1", SAT1)],
      votes: [vote("t1", "c"), vote("t1", "d"), vote("t1", "e")],
    });
    expect(result).toMatchObject({ status: "SCORED", score: 80, votesCounted: 3 });
  });

  it("mixed votes: one 'did not take part' among two yes → 60", () => {
    // (1 + 2) / (2 + 3) = 3/5 = 0.6 → 60
    const result = score({
      teams: [team("t1", SAT1)],
      votes: [vote("t1", "c"), vote("t1", "d"), vote("t1", "e", false)],
    });
    expect(result).toMatchObject({
      status: "SCORED",
      score: 60,
      explanation: { tookPartVotes: 2, didNotTakePartVotes: 1 },
    });
  });

  it("everyone says no → 25", () => {
    // (1 + 0) / (2 + 2) = 1/4 → 25
    const result = score({ teams: [team("t1", SAT1)], votes: [vote("t1", "c", false), vote("t1", "d", false)] });
    expect(result).toMatchObject({ status: "SCORED", score: 25 });
  });

  it("several teams with different teammates → 71", () => {
    // t1: c yes, d yes; t2: e yes, f yes, g no. All weights 1.
    // (1 + 4) / (2 + 5) = 5/7 = 0.714… → 71
    const result = score({
      teams: [team("t1", SAT1), team("t2", SAT2)],
      votes: [vote("t1", "c"), vote("t1", "d"), vote("t2", "e"), vote("t2", "f"), vote("t2", "g", false)],
    });
    expect(result).toMatchObject({ status: "SCORED", score: 71, teamsCounted: 2, votesCounted: 5 });
  });

  it("two friends alone (2-person team) → NOT_ENOUGH_DATA", () => {
    // Only one distinct voter (b) on the team: below the minimum of 2.
    expect(score({ teams: [team("t1", SAT1)], votes: [vote("t1", "b")] })).toEqual({ status: "NOT_ENOUGH_DATA" });
  });

  it("two friends alone, repeatedly across three teams → still NOT_ENOUGH_DATA", () => {
    const result = score({
      teams: [team("t1", SAT1), team("t2", SAT2), team("t3", SAT3)],
      votes: [vote("t1", "b"), vote("t2", "b"), vote("t3", "b")],
    });
    expect(result).toEqual({ status: "NOT_ENOUGH_DATA" });
  });

  it("a team where only the friend has voted so far does not count", () => {
    // t1 is a 3-person team but c has not voted: 1 distinct voter → not counted.
    expect(score({ teams: [team("t1", SAT1)], votes: [vote("t1", "b")] })).toEqual({ status: "NOT_ENOUGH_DATA" });
  });

  it("friend says yes, honest teammate says no → 50, not 100", () => {
    // (1 + 1) / (2 + 2) = 2/4 → 50
    const result = score({ teams: [team("t1", SAT1)], votes: [vote("t1", "b"), vote("t1", "c", false)] });
    expect(result).toMatchObject({ status: "SCORED", score: 50 });
  });

  it("down-weights a repeated confirmer: friend b yes on 3 teams, a different stranger says no each time → 41", () => {
    // Weights: t1 b=1, c=1; t2 b=1/2, d=1; t3 b=1/3, e=1.
    // weighted yes = 1 + 1/2 + 1/3 = 1.8333…; weighted total = 1.8333… + 3 = 4.8333…
    // (1 + 1.8333) / (2 + 4.8333) = 2.8333 / 6.8333 = 0.4146… → 41
    // (Without down-weighting it would be (1 + 3) / (2 + 6) = 50.)
    const result = score({
      teams: [team("t1", SAT1), team("t2", SAT2), team("t3", SAT3)],
      votes: [
        vote("t1", "b"),
        vote("t1", "c", false),
        vote("t2", "b"),
        vote("t2", "d", false),
        vote("t3", "b"),
        vote("t3", "e", false),
      ],
    });
    expect(result).toMatchObject({
      status: "SCORED",
      score: 41,
      teamsCounted: 3,
      votesCounted: 6,
      explanation: { repeatVotes: 2 },
    });
    if (result.status === "SCORED") {
      expect(result.explanation.weightedTookPart).toBeCloseTo(11 / 6, 10);
      expect(result.explanation.weightedTotal).toBeCloseTo(29 / 6, 10);
    }
  });

  it("orders teams by weekend date, not input order, for the 1/k weights", () => {
    // Same data as above, given newest-first: the result must not change.
    const result = score({
      teams: [team("t3", SAT3), team("t2", SAT2), team("t1", SAT1)],
      votes: [
        vote("t3", "e", false),
        vote("t3", "b"),
        vote("t2", "d", false),
        vote("t2", "b"),
        vote("t1", "c", false),
        vote("t1", "b"),
      ],
    });
    expect(result).toMatchObject({ status: "SCORED", score: 41 });
  });

  it("ignores teams that never started or whose weekend has not ended", () => {
    const result = score({
      teams: [team("forming", SAT1, "FORMING"), team("running", SAT3, "STARTED")],
      votes: [vote("forming", "c"), vote("forming", "d"), vote("running", "c"), vote("running", "d")],
      now: new Date("2026-01-25T12:00:00.000Z"), // Sunday of SAT3's weekend
    });
    expect(result).toEqual({ status: "NOT_ENOUGH_DATA" });
  });

  it("a weekend counts from Monday 00:00 UTC exactly", () => {
    const input = { teams: [team("t1", SAT1, "STARTED")], votes: [vote("t1", "c"), vote("t1", "d")] };
    expect(score({ ...input, now: new Date("2026-01-11T23:59:59.999Z") })).toEqual({ status: "NOT_ENOUGH_DATA" });
    expect(score({ ...input, now: new Date("2026-01-12T00:00:00.000Z") })).toMatchObject({ score: 75 });
  });

  it("ignores votes for teams it was not told about and duplicate votes", () => {
    const result = score({
      teams: [team("t1", SAT1)],
      votes: [vote("t1", "c"), vote("t1", "c", false), vote("t1", "d"), vote("other", "x", false)],
    });
    // c counted once (its first vote after sorting is kept), d once → 2 votes.
    expect(result).toMatchObject({ status: "SCORED", votesCounted: 2 });
  });

  it("is deterministic and always within 0–100", () => {
    const teams = Array.from({ length: 30 }, (_, i) =>
      team(`t${i}`, new Date(SAT1.getTime() + i * 7 * 86_400_000)),
    );
    const allYes = teams.flatMap((t) => [vote(t.teamId, `a-${t.teamId}`), vote(t.teamId, `b-${t.teamId}`), vote(t.teamId, `c-${t.teamId}`)]);
    const allNo = allYes.map((v) => ({ ...v, tookPart: false }));
    const high = computeReliability({ teams, votes: allYes, now: new Date("2027-01-01T00:00:00Z") });
    const low = computeReliability({ teams, votes: allNo, now: new Date("2027-01-01T00:00:00Z") });
    expect(high).toEqual(computeReliability({ teams, votes: [...allYes].reverse(), now: new Date("2027-01-01T00:00:00Z") }));
    // 90 yes: (1 + 90) / (2 + 90) = 0.989 → 99; 90 no: 1 / 92 = 0.0109 → 1
    expect(high).toMatchObject({ score: 99 });
    expect(low).toMatchObject({ score: 1 });
  });
});
