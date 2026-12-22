/**
 * Pure reliability score calculation (no I/O). See docs/notes/10-reliability.md.
 *
 * 1. A team counts for the user when it started (STARTED or SHIPPED), its
 *    weekend has ended, and at least `minDistinctVotersPerTeam` DIFFERENT
 *    teammates voted on the user. Votes from other teams are ignored.
 * 2. Counted teams are taken oldest weekend first (ties: team id). A teammate's
 *    vote in the k-th counted team in which they voted on this user weighs 1/k.
 * 3. score = round(100 × (priorYes + Σ w·tookPart) / (priorVotes + Σ w)).
 */
import { RELIABILITY, type ReliabilityConfig } from "@/config/reliability";
import { weekendEnd } from "@/lib/dates";

export type ReliabilityVote = {
  teamId: string;
  confirmerId: string;
  tookPart: boolean;
};

export type ReliabilityTeam = {
  teamId: string;
  status: "FORMING" | "STARTED" | "SHIPPED";
  /** The Saturday of the team's weekend (UTC date). */
  weekendDate: Date;
};

export type ReliabilityInput = {
  votes: readonly ReliabilityVote[];
  teams: readonly ReliabilityTeam[];
  now: Date;
};

export type ReliabilityExplanation = {
  tookPartVotes: number;
  didNotTakePartVotes: number;
  /** Votes weighing less than 1 because the same teammate voted in an earlier counted team. */
  repeatVotes: number;
  weightedTookPart: number;
  weightedTotal: number;
  priorYes: number;
  priorVotes: number;
};

export type ReliabilityResult =
  | { status: "NOT_ENOUGH_DATA" }
  | {
      status: "SCORED";
      /** 0–100 integer. */
      score: number;
      teamsCounted: number;
      votesCounted: number;
      explanation: ReliabilityExplanation;
    };

/** How the score is worked out, as shown on the profile: a lead sentence plus the rules. */
export const RELIABILITY_EXPLANATION = {
  lead: "The share of \u201ctook part\u201d answers from teammates.",
  points: [
    "Only finished weekends where at least two different teammates answered count.",
    "Two neutral starting answers (one yes, one no) are added, so a single weekend cannot give 100%.",
    "A teammate who answers again on a later team counts half the second time, a third the third time and so on, so building with the same friend again adds little.",
  ],
} as const;

type WeightedVote = ReliabilityVote & { weight: number };

function isFinished(team: ReliabilityTeam, now: Date): boolean {
  return team.status !== "FORMING" && now.getTime() >= weekendEnd(team.weekendDate).getTime();
}

function compareTeams(a: ReliabilityTeam, b: ReliabilityTeam): number {
  const byDate = a.weekendDate.getTime() - b.weekendDate.getTime();
  if (byDate !== 0) return byDate;
  return a.teamId < b.teamId ? -1 : a.teamId > b.teamId ? 1 : 0;
}

/** One vote per (team, confirmer): the DB guarantees it, this keeps the function safe on any input. */
function uniqueVotesForTeam(votes: readonly ReliabilityVote[], teamId: string): ReliabilityVote[] {
  const seen = new Set<string>();
  return [...votes]
    .filter((vote) => vote.teamId === teamId)
    .sort((a, b) => (a.confirmerId < b.confirmerId ? -1 : a.confirmerId > b.confirmerId ? 1 : 0))
    .filter((vote) => {
      if (seen.has(vote.confirmerId)) return false;
      seen.add(vote.confirmerId);
      return true;
    });
}

/** Votes of counted teams, each with its 1/k weight. */
function weightedVotes(input: ReliabilityInput, config: ReliabilityConfig): { votes: WeightedVote[]; teamsCounted: number } {
  const countedTeams = [...input.teams]
    .filter((team) => isFinished(team, input.now))
    .sort(compareTeams)
    .map((team) => uniqueVotesForTeam(input.votes, team.teamId))
    .filter((teamVotes) => teamVotes.length >= config.minDistinctVotersPerTeam);

  const timesSeen = new Map<string, number>();
  const votes = countedTeams.flatMap((teamVotes) =>
    teamVotes.map((vote) => {
      const k = (timesSeen.get(vote.confirmerId) ?? 0) + 1;
      timesSeen.set(vote.confirmerId, k);
      return { ...vote, weight: 1 / k };
    }),
  );
  return { votes, teamsCounted: countedTeams.length };
}

export function computeReliability(
  input: ReliabilityInput,
  config: ReliabilityConfig = RELIABILITY,
): ReliabilityResult {
  const { votes, teamsCounted } = weightedVotes(input, config);
  if (teamsCounted === 0) return { status: "NOT_ENOUGH_DATA" };

  const weightedTookPart = votes.reduce((sum, v) => sum + (v.tookPart ? v.weight : 0), 0);
  const weightedTotal = votes.reduce((sum, v) => sum + v.weight, 0);
  const ratio = (config.priorYes + weightedTookPart) / (config.priorVotes + weightedTotal);
  const score = Math.min(100, Math.max(0, Math.round(ratio * 100)));
  const tookPartVotes = votes.filter((v) => v.tookPart).length;

  return {
    status: "SCORED",
    score,
    teamsCounted,
    votesCounted: votes.length,
    explanation: {
      tookPartVotes,
      didNotTakePartVotes: votes.length - tookPartVotes,
      repeatVotes: votes.filter((v) => v.weight < 1).length,
      weightedTookPart,
      weightedTotal,
      priorYes: config.priorYes,
      priorVotes: config.priorVotes,
    },
  };
}
