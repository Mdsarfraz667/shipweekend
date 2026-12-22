/**
 * Reliability score constants (docs/notes/10-reliability.md).
 *
 * score = round(100 × (PRIOR_YES + Σ w·tookPart) / (PRIOR_VOTES + Σ w))
 * over the votes of counted teams, where w = 1/k for the k-th counted team in
 * which the same teammate voted on this user.
 */
export const RELIABILITY = {
  /**
   * A team only counts for a user when at least this many DIFFERENT teammates
   * voted on them. 2 means a pair of friends can never produce a score alone,
   * and 2-person teams never count.
   */
  minDistinctVotersPerTeam: 2,
  /** Neutral starting votes ("as if" votes) so one perfect team cannot give 100%. */
  priorVotes: 2,
  /** How many of the starting votes are "took part" (1 of 2 = start at 50%). */
  priorYes: 1,
} as const;

export type ReliabilityConfig = typeof RELIABILITY;
