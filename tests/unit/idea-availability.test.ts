import { describe, expect, it } from "vitest";
import { AVAILABILITY_LABEL, ideaAvailability, type IdeaAvailabilityInput } from "@/lib/idea-availability";

const SATURDAY = new Date("2026-12-26T00:00:00.000Z");
const BEFORE = new Date("2026-12-23T12:00:00.000Z");
const MONDAY_AFTER = new Date("2026-12-28T00:00:00.000Z");

function idea(overrides: Partial<IdeaAvailabilityInput> = {}): IdeaAvailabilityInput {
  return { status: "OPEN", weekendDate: SATURDAY, team: { status: "FORMING" }, openSlots: 1, ...overrides };
}

describe("ideaAvailability", () => {
  it("is Open only for an open idea with a forming team and an open role before the weekend ends", () => {
    expect(ideaAvailability(idea(), BEFORE)).toBe("OPEN");
    expect(AVAILABILITY_LABEL.OPEN).toBe("Open");
  });

  it("says Team full when every role is filled", () => {
    expect(ideaAvailability(idea({ openSlots: 0 }), BEFORE)).toBe("TEAM_FULL");
    expect(AVAILABILITY_LABEL.TEAM_FULL).toBe("Team full");
  });

  it("says Building once the team has started, even with unfilled roles", () => {
    expect(ideaAvailability(idea({ team: { status: "STARTED" }, openSlots: 2 }), BEFORE)).toBe("BUILDING");
  });

  it("says Shipped for a shipped team, before and after the weekend", () => {
    expect(ideaAvailability(idea({ team: { status: "SHIPPED" } }), BEFORE)).toBe("SHIPPED");
    expect(ideaAvailability(idea({ team: { status: "SHIPPED" } }), MONDAY_AFTER)).toBe("SHIPPED");
  });

  it("says Closed for a closed idea whatever the team state", () => {
    expect(ideaAvailability(idea({ status: "CLOSED" }), BEFORE)).toBe("CLOSED");
    expect(ideaAvailability(idea({ status: "CLOSED", team: { status: "SHIPPED" } }), BEFORE)).toBe("CLOSED");
  });

  it("says Weekend over from Monday 00:00 UTC for teams that did not ship", () => {
    expect(ideaAvailability(idea(), new Date(MONDAY_AFTER.getTime() - 1))).toBe("OPEN");
    expect(ideaAvailability(idea(), MONDAY_AFTER)).toBe("WEEKEND_OVER");
    expect(ideaAvailability(idea({ team: { status: "STARTED" } }), MONDAY_AFTER)).toBe("WEEKEND_OVER");
  });
});
