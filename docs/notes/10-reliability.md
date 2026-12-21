# Feature 10 — Participation confirmation and the reliability score

## What it does

After a team's weekend ends (Monday 00:00 UTC after the Saturday), each member answers, for every
other teammate, "took part" or "did not take part". Answers are final (one per teammate per team).
From those answers every user gets a reliability score on their public profile.

## The formula

Constants live in `src/config/reliability.ts`; the pure calculation is `computeReliability` in
`src/lib/reliability.ts`.

| Constant | Value | Meaning |
|---|---|---|
| `minDistinctVotersPerTeam` | 2 | A team counts for a user only when at least 2 different teammates answered about them. |
| `priorVotes` | 2 | Two neutral "starting" answers are always added... |
| `priorYes` | 1 | ...one "took part" and one "did not". So the score starts at 50% and one team can never give 100%. |

Steps, for user U:

1. **Which teams count ("finished" teams).** A team counts when all three hold: its status is
   STARTED or SHIPPED, the weekend has ended (`now ≥ weekendEnd(weekendDate)`), and at least
   **2 distinct teammates** have answered about U. Answers from any other team are ignored.
2. **Weights.** Counted teams are put in order, oldest weekend first (ties broken by team id).
   If teammate X answers about U in the k-th counted team in which X has answered about U,
   that answer weighs **1/k** (1, then 1/2, then 1/3 …).
3. **Score.**

   ```
   score = round(100 × (1 + Σ w·[took part]) / (2 + Σ w))
   ```

   "Not enough data" when no team counts.

Output: `{ status: "NOT_ENOUGH_DATA" }` or
`{ status: "SCORED", score (0–100 integer), teamsCounted, votesCounted, explanation }` where
`explanation` holds the raw yes/no counts, how many answers were down-weighted, the weighted sums and
the prior.

### Worked example 1 — one clean team

Ana's team of three: Ben and Cara both say "took part". Both weights are 1.
`(1 + 2) / (2 + 2) = 3/4 = 0.75` → **75**. (Four teammates all saying yes: `(1+3)/(2+3)` → 80.)

### Worked example 2 — the repeat friend

Ana builds three weekends running with her friend Ben, plus a different stranger each time.
Ben says "took part" every time; each stranger says "did not take part".

| Team | Ben's weight | Stranger's weight |
|---|---|---|
| 1 | 1 | 1 |
| 2 | 1/2 | 1 |
| 3 | 1/3 | 1 |

Weighted yes = 1 + 1/2 + 1/3 = 11/6. Weighted total = 11/6 + 3 = 29/6.
`(1 + 11/6) / (2 + 29/6) = (17/6) / (41/6) = 17/41 = 0.41` → **41**.
A plain average would give 50 (3 yes, 3 no). Both examples are unit tests
(`tests/unit/reliability.test.ts`) and integration tests with real rows
(`tests/integration/reliability.test.ts`).

## How it resists two friends voting each other up

- **A pair can never produce a score on its own.** A team only counts when 2 different
  teammates answered about you. In a 2-person team there is only one other person, so
  **2-person teams never count**, for anyone. That is a real cost: honest pairs get no score from
  those weekends. We accept it, because otherwise "build alone with your friend, vote yes" would be
  the easiest way to farm a perfect score.
- **One friend cannot outvote the rest.** Each answer counts once; in a team of four, one friend's
  "yes" is one of three answers, and an honest "no" pulls the score down just as much.
- **Repeating the same friend adds little.** Their second answer counts half, the third a third.
  Ten weekends with the same friend add about 2.9 answers' worth of weight, not 10.
- **No quick 100%.** The two neutral starting answers mean one perfect team gives 75–80%, and you
  need many answers from many different people to get into the high 90s.

### Where it does not protect

- **Three (or four) colluding friends** in a 3- or 4-person team can all vouch for each other;
  each of them gets two (or three) distinct voters, and the team counts. Repeating the same group
  is down-weighted but not blocked: new teams with the same friends still add some weight.
- **Fake accounts.** If one person controls several GitHub accounts that pass the experience gate,
  they can fill a team. The gate (account age, merged PRs, contributions) makes this costly but not
  impossible.
- **Silence.** A teammate who never answers cannot hurt you, so a no-show whose teammates do not
  bother to answer keeps "not enough data" instead of a low score.

What would be needed to stop collusion: weight an answer by the confirmer's own independence
(e.g. how many distinct people they have built with), require objective evidence (commits to the
team repo during the weekend from each member's GitHub account — the repo URL is already stored for
the planned webhooks phase), or graph-based detection of closed groups that only ever team up with
each other.

## Alternatives rejected

| Option | Why not |
|---|---|
| Simple average of all yes/no answers | One friend repeated across ten teams counts ten times; a 2-person team gives 100% after one weekend. |
| Elo-like / PageRank-style rating | Hard to explain in two sentences, order-dependent, and needs far more data than a weekend platform has. |
| Owner-only rating | One person decides; owners can be the friend, or can punish a member they argued with; nobody rates the owner. |
| Self-report ("I took part") | Everyone says yes; it measures nothing. |
| Mutual-vote discount (lower weight when A and B vote each other up) | Considered. It also punishes the normal honest case (everyone who built together says yes to each other), and the distinct-voter rule plus 1/k already cover the pair case. Kept out for simplicity. |

## Request path for "confirm"

1. Team page renders `<ParticipationSection teamId>` (server component). It reads the session
   (`getCurrentUser`) and calls `getConfirmationState(teamId, viewerId)`.
2. For each teammate without an answer it renders `ConfirmParticipationForm` (client): hidden
   `teamId` and `subjectId`, two submit buttons `tookPart=yes|no`, `useActionState` for pending
   state and the status message.
3. Submit → server action `confirmParticipationAction` (`src/server/actions/participation.ts`):
   `requireUser()` (redirects to sign-in if needed), maps `yes/no` to a boolean and calls
   `confirmParticipation(user.id, input, getDeps())`. The confirmer is always the session user.
4. Service (`src/server/services/participation.ts`): Zod → load team with members →
   checks → insert. Returns a `Result`.
5. On success the action revalidates `/teams/<id>` and the `/u/[username]` page, and the section
   re-renders showing the recorded answer.

## Where the permission checks live, and how someone might try to bypass them

All rules are in the service, read from the database, never from the form:

| Rule | Check | DB backstop |
|---|---|---|
| Team exists | `NOT_FOUND` | FK |
| Actor is a member of this team | membership loaded from `TeamMember` → `FORBIDDEN` | — |
| Not about yourself | `RULE_VIOLATION` | `CHECK ("confirmerId" <> "subjectId")` |
| Subject is a member of this team | `RULE_VIOLATION` | — |
| Team started (STARTED/SHIPPED) | `RULE_VIOLATION` | — |
| Weekend ended | `deps.now() ≥ weekendEnd(idea.weekendDate)` → `RULE_VIOLATION` | — |
| Once per teammate | lookup → `CONFLICT` | `unique(teamId, confirmerId, subjectId)`; a P2002 from a race is mapped to `CONFLICT` |

Bypass attempts and why they fail:

- **Post the action with someone else's id as confirmer.** There is no confirmer field; the action
  uses the session user.
- **Call the action for a team you are not on** (it is a public endpoint). Membership is read from
  the database → `FORBIDDEN`.
- **Pick a subject from another team, or yourself.** Rejected by the service; self is also blocked by
  the CHECK.
- **Double-click / two tabs / a script firing requests in parallel.** The unique index lets only
  one insert win; the other gets `CONFLICT`, never a 500 (tested with `Promise.all`).
- **Vote early by changing the clock.** Time comes from the server (`deps.now()`), not the client.
- **Send `tookPart=maybe` or huge ids.** Zod rejects them (`VALIDATION`).
- The UI hiding the form for non-members is cosmetic; the service is the real gate.

## Plain explanation shown on the profile

> This is the share of "took part" answers from teammates, counting only finished weekends where at
> least two different teammates answered, plus two neutral starting answers (one yes, one no) so a
> single weekend cannot give 100%. A teammate who answers again on a later team counts half the
> second time, a third the third time and so on, so building with the same friend again adds little.

## Likely interview questions

1. **"Why not just average the yes votes?"** — Because the average is trivially gamed: two friends
   on a 2-person team give each other 100% after one weekend, and repeating it ten times looks like
   ten independent confirmations. The distinct-voter rule removes the pair case, the 1/k weight
   removes the repetition, and the prior stops one lucky weekend from showing as perfect.
2. **"What happens with two concurrent submissions?"** — Both can pass the "already answered?" check.
   The database's unique index on (teamId, confirmerId, subjectId) lets exactly one insert succeed;
   the other raises P2002, which the service maps to `CONFLICT`. The check before the insert is only
   for a nicer message; the index is the guarantee. There is a test that fires two calls with
   `Promise.all`.
3. **"Why is the calculation a pure function?"** — It has no I/O, takes votes, team facts and `now`,
   and returns the result. That makes the formula unit-testable with hand-calculated numbers,
   deterministic (it sorts its input), and easy to change without touching the database code.
   The query just loads rows and calls it.
4. **"Isn't it unfair that 2-person teams never count?"** — Yes, it costs honest pairs. The
   alternative is letting any pair mint a score. A fairer future fix is objective evidence: each
   member's commits to the team repository during the weekend, which needs no trust in teammates.
5. **"Where would you enforce the rules if you added an API for a mobile app?"** — Nowhere new.
   The service takes `(actorId, input, deps)` and owns every rule; a REST route would authenticate,
   then call the same function, exactly like the server action does. The DB constraints protect
   even code paths that skip the service.
