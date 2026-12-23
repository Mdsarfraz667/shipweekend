import { describe, expect, it } from "vitest";
import { nextStep, NEXT_STEP, type NextStepInput } from "@/lib/next-step";

// Weekend of Saturday 2026-01-10: it closes at Monday 2026-01-12 00:00 UTC.
const SATURDAY = new Date("2026-01-10T00:00:00.000Z");
const MONDAY_MS = Date.parse("2026-01-12T00:00:00.000Z");
const BEFORE_WEEKEND = new Date("2026-01-07T12:00:00.000Z");
const DURING_WEEKEND = new Date("2026-01-10T15:00:00.000Z");
const AFTER_WEEKEND = new Date("2026-01-14T09:00:00.000Z");

const TEAM_ID = "team_1";
const IDEA_ID = "idea_1";

function at(now: Date) {
  return { now: () => new Date(now) };
}

function input(overrides: Partial<NextStepInput> = {}): NextStepInput {
  return {
    teamId: TEAM_ID,
    ideaId: IDEA_ID,
    ideaOpen: true,
    status: "FORMING",
    hasGoal: false,
    hasDemo: false,
    weekendDate: SATURDAY,
    isOwner: true,
    unansweredConfirmations: 0,
    ...overrides,
  };
}

describe("nextStep: forming team before the weekend ends", () => {
  it("owner without a goal is told to set it, with a link to the goal", () => {
    expect(nextStep(input(), at(BEFORE_WEEKEND))).toEqual({
      sentence: NEXT_STEP.setGoal,
      href: `/teams/${TEAM_ID}#goal-heading`,
    });
    expect(NEXT_STEP.setGoal).toBe("Set the goal");
  });

  it("member without a goal waits for the owner, no link", () => {
    expect(nextStep(input({ isOwner: false }), at(BEFORE_WEEKEND))).toEqual({
      sentence: "Waiting for the owner to set the goal",
      href: null,
    });
  });

  it("owner with a goal is told to start the team", () => {
    expect(nextStep(input({ hasGoal: true }), at(DURING_WEEKEND))).toEqual({
      sentence: "Start the team when you are ready",
      href: `/teams/${TEAM_ID}#goal-heading`,
    });
  });

  it("member with a goal waits for the owner to start", () => {
    expect(nextStep(input({ hasGoal: true, isOwner: false }), at(DURING_WEEKEND))).toEqual({
      sentence: "Waiting for the owner to start the team",
      href: null,
    });
  });
});

describe("nextStep: started team before the weekend ends", () => {
  it("without a demo, owner and member are told to submit it before Monday", () => {
    for (const isOwner of [true, false]) {
      expect(nextStep(input({ status: "STARTED", hasGoal: true, isOwner }), at(DURING_WEEKEND))).toEqual({
        sentence: "Submit the demo before Monday 00:00 UTC",
        href: `/teams/${TEAM_ID}#team-demo-heading`,
      });
    }
  });

  it("with a demo (shipped) it says the demo is in and editable until Monday", () => {
    const expected = { sentence: "Demo is in. You can edit it until Monday 00:00 UTC", href: `/teams/${TEAM_ID}#team-demo-heading` };
    expect(nextStep(input({ status: "SHIPPED", hasGoal: true, hasDemo: true }), at(DURING_WEEKEND))).toEqual(expected);
    // A started team whose demo row exists reads the same, whatever the stored status.
    expect(nextStep(input({ status: "STARTED", hasGoal: true, hasDemo: true }), at(DURING_WEEKEND))).toEqual(expected);
  });
});

describe("nextStep: after the weekend", () => {
  it("unanswered confirmations: confirm who took part", () => {
    for (const status of ["STARTED", "SHIPPED"] as const) {
      expect(
        nextStep(input({ status, hasGoal: true, hasDemo: status === "SHIPPED", unansweredConfirmations: 2 }), at(AFTER_WEEKEND)),
      ).toEqual({ sentence: "Confirm who took part", href: `/teams/${TEAM_ID}#participation-title` });
    }
  });

  it("all answered, or nobody to confirm: nothing left to do", () => {
    expect(nextStep(input({ status: "SHIPPED", hasGoal: true, hasDemo: true }), at(AFTER_WEEKEND))).toEqual({
      sentence: "Nothing left to do",
      href: null,
    });
    expect(nextStep(input({ status: "STARTED", hasGoal: true, isOwner: false }), at(AFTER_WEEKEND))).toEqual({
      sentence: "Nothing left to do",
      href: null,
    });
  });

  // F-18: the owner of a missed idea (open, never started) is told to move it or close it.
  // Before F-18 the owner also got "never started"; members and closed ideas still do.
  it("a team that never started says so, with or without a goal, for members", () => {
    for (const hasGoal of [true, false]) {
      expect(nextStep(input({ hasGoal, isOwner: false }), at(AFTER_WEEKEND))).toEqual({
        sentence: "The weekend is over and the team never started",
        href: null,
      });
    }
  });

  it("the owner of a missed idea is told to move it or close it, with a link to the idea's owner controls", () => {
    for (const hasGoal of [true, false]) {
      expect(nextStep(input({ hasGoal }), at(AFTER_WEEKEND))).toEqual({
        sentence: "Move it to the next weekend or close it",
        href: `/ideas/${IDEA_ID}#owner-controls-title`,
      });
    }
    expect(NEXT_STEP.moveOrClose).toBe("Move it to the next weekend or close it");
  });

  it("a closed idea whose team never started is not offered the move", () => {
    expect(nextStep(input({ ideaOpen: false }), at(AFTER_WEEKEND))).toEqual({
      sentence: "The weekend is over and the team never started",
      href: null,
    });
  });
});

describe("nextStep: the Monday 00:00 UTC boundary", () => {
  const started = input({ status: "STARTED", hasGoal: true, unansweredConfirmations: 1 });

  it("1 ms before Monday 00:00 UTC the demo can still be submitted", () => {
    expect(nextStep(started, at(new Date(MONDAY_MS - 1))).sentence).toBe("Submit the demo before Monday 00:00 UTC");
    expect(nextStep(input(), at(new Date(MONDAY_MS - 1))).sentence).toBe("Set the goal");
  });

  it("exactly at Monday 00:00 UTC the weekend is over", () => {
    expect(nextStep(started, at(new Date(MONDAY_MS))).sentence).toBe("Confirm who took part");
    expect(nextStep(input({ isOwner: false }), at(new Date(MONDAY_MS))).sentence).toBe(
      "The weekend is over and the team never started",
    );
    expect(nextStep(input(), at(new Date(MONDAY_MS))).sentence).toBe("Move it to the next weekend or close it");
    expect(nextStep(input(), at(new Date(MONDAY_MS - 1))).sentence).toBe("Set the goal");
  });

  it("1 ms after Monday 00:00 UTC the weekend is over", () => {
    expect(nextStep(started, at(new Date(MONDAY_MS + 1))).sentence).toBe("Confirm who took part");
    expect(nextStep({ ...started, unansweredConfirmations: 0 }, at(new Date(MONDAY_MS + 1))).sentence).toBe(
      "Nothing left to do",
    );
  });

  it("reads the time only from deps.now()", () => {
    let calls = 0;
    const deps = {
      now: () => {
        calls += 1;
        return new Date(MONDAY_MS - 1);
      },
    };
    nextStep(started, deps);
    expect(calls).toBeGreaterThan(0);
  });
});
