import { isWeekendOver } from "@/lib/dates";
import type { TeamStatusValue } from "@/lib/team-phase";

/**
 * "What to do next" for one team on the dashboard (docs/FEATURES.md F-14): one plain
 * sentence and, when the viewer can act, a link to the place on the team page where
 * they do it. A pure function of the team's state and the injected clock, so the
 * Monday 00:00 UTC boundary is tested to the millisecond.
 */

export type NextStepInput = {
  teamId: string;
  status: TeamStatusValue;
  hasGoal: boolean;
  /** True when the team's demo row exists (the first submit also marks the team SHIPPED). */
  hasDemo: boolean;
  /** The weekend's Saturday; the weekend ends Monday 00:00 UTC after it. */
  weekendDate: Date;
  /** True when the viewer owns the team. */
  isOwner: boolean;
  /** Teammates the viewer has not answered "took part?" for yet (0 when there is nobody to confirm). */
  unansweredConfirmations: number;
};

export type NextStep = { sentence: string; href: string | null };

export const NEXT_STEP = {
  setGoal: "Set the goal",
  waitForGoal: "Waiting for the owner to set the goal",
  startTeam: "Start the team when you are ready",
  waitForStart: "Waiting for the owner to start the team",
  submitDemo: "Submit the demo before Monday 00:00 UTC",
  demoIn: "Demo is in. You can edit it until Monday 00:00 UTC",
  confirm: "Confirm who took part",
  done: "Nothing left to do",
  neverStarted: "The weekend is over and the team never started",
} as const;

/** Heading ids on /teams/[id] (plan-section.tsx, demo-section.tsx, participation-section.tsx). */
const ANCHOR = {
  goal: "goal-heading",
  demo: "team-demo-heading",
  confirm: "participation-title",
} as const;

function teamLink(teamId: string, anchor: string): string {
  return `/teams/${encodeURIComponent(teamId)}#${anchor}`;
}

export function nextStep(team: NextStepInput, deps: { now: () => Date }): NextStep {
  const weekendOver = isWeekendOver(team.weekendDate, deps.now());

  if (team.status === "FORMING") {
    if (weekendOver) return { sentence: NEXT_STEP.neverStarted, href: null };
    if (!team.hasGoal) {
      return team.isOwner
        ? { sentence: NEXT_STEP.setGoal, href: teamLink(team.teamId, ANCHOR.goal) }
        : { sentence: NEXT_STEP.waitForGoal, href: null };
    }
    return team.isOwner
      ? { sentence: NEXT_STEP.startTeam, href: teamLink(team.teamId, ANCHOR.goal) }
      : { sentence: NEXT_STEP.waitForStart, href: null };
  }

  if (weekendOver) {
    return team.unansweredConfirmations > 0
      ? { sentence: NEXT_STEP.confirm, href: teamLink(team.teamId, ANCHOR.confirm) }
      : { sentence: NEXT_STEP.done, href: null };
  }

  const demoIn = team.hasDemo || team.status === "SHIPPED";
  return { sentence: demoIn ? NEXT_STEP.demoIn : NEXT_STEP.submitDemo, href: teamLink(team.teamId, ANCHOR.demo) };
}
