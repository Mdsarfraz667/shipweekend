import { describe, expect, it } from "vitest";
import { SEED_USERS, seedTeams } from "../../prisma/seed/data";
import { isWeekendOver } from "@/lib/dates";
import { bestFit, matchRole, type FitLabel } from "@/lib/matching";

/** The seed must show every fit label to seed-kai or seed-cara on the browsable ideas, in winter and summer. */
function labelsFor(now: Date): Set<FitLabel> {
  const users = new Map(SEED_USERS.map((user) => [user.key, user]));
  const browsable = seedTeams(now).filter((team) => team.ideaStatus === "OPEN" && team.teamStatus === "FORMING" && !isWeekendOver(team.weekendDate, now));
  const labels = new Set<FitLabel>();
  for (const viewerKey of ["kai", "cara"]) {
    const viewer = users.get(viewerKey)!;
    for (const team of browsable) {
      const owner = users.get(team.ownerKey)!;
      const involved = team.ownerKey === viewerKey || team.roles.some((role) => role.memberKey === viewerKey);
      if (involved) continue;
      const fits = team.roles
        .filter((role) => !role.memberKey)
        .map((role) =>
          matchRole({
            developer: { skills: viewer.skills, experienceLevel: viewer.level, timezone: viewer.timezone },
            owner: { experienceLevel: owner.level, timezone: owner.timezone },
            idea: { stack: team.stack, weekendDate: team.weekendDate },
            role: role.name,
          }),
        );
      const best = bestFit(fits);
      if (best) labels.add(best.label);
    }
  }
  return labels;
}

describe("seed data and matching", () => {
  it.each([new Date("2026-12-23T12:00:00Z"), new Date("2026-07-01T12:00:00Z")])(
    "gives seed-kai and seed-cara a Strong, a Good and a Partial fit (%s)",
    (now) => {
      expect([...labelsFor(now)].sort()).toEqual(["GOOD", "PARTIAL", "STRONG"]);
    },
  );
});
