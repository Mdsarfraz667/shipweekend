import { describe, expect, it } from "vitest";
import { TEAM_STATUS_LABEL, notStartedConfirmationNotice, teamDisplayStatus } from "@/lib/team-phase";

describe("teamDisplayStatus", () => {
  it("keeps the stored status while the weekend runs", () => {
    expect(teamDisplayStatus("FORMING", false)).toBe("FORMING");
    expect(teamDisplayStatus("STARTED", false)).toBe("STARTED");
    expect(teamDisplayStatus("SHIPPED", false)).toBe("SHIPPED");
  });

  it("a started team whose weekend closed without a demo reads 'Weekend over'", () => {
    expect(teamDisplayStatus("STARTED", true)).toBe("WEEKEND_OVER");
    expect(TEAM_STATUS_LABEL[teamDisplayStatus("STARTED", true)]).toBe("Weekend over");
    expect(TEAM_STATUS_LABEL.STARTED).toBe("Building");
  });

  it("a shipped team stays 'Shipped'; a team that never started is also over", () => {
    expect(teamDisplayStatus("SHIPPED", true)).toBe("SHIPPED");
    expect(teamDisplayStatus("FORMING", true)).toBe("WEEKEND_OVER");
  });
});

describe("notStartedConfirmationNotice", () => {
  it("before the weekend ends it says when confirming opens, not that the team never started", () => {
    expect(notStartedConfirmationNotice(false)).toBe("Confirming opens after the weekend, once the team has started.");
  });

  it("after the weekend it says the team never started", () => {
    expect(notStartedConfirmationNotice(true)).toBe("This team never started, so there is nothing to confirm.");
  });
});
