import "server-only";
import { z } from "zod";
import { weekendEnd } from "@/lib/dates";
import { db } from "@/server/db";
import type { Deps } from "@/server/deps";
import { err, fromZodError, ok, type Result } from "@/server/result";
import { translateOrThrow } from "@/server/services/team-lock";

const ID_MAX_LENGTH = 64;

export const confirmParticipationSchema = z.object({
  teamId: z.string().trim().min(1, "Team is required.").max(ID_MAX_LENGTH),
  subjectId: z.string().trim().min(1, "Teammate is required.").max(ID_MAX_LENGTH),
  tookPart: z.boolean({ error: "Choose whether this teammate took part." }),
});

export type ConfirmParticipationInput = z.infer<typeof confirmParticipationSchema>;

export type ParticipationConfirmationDto = {
  id: string;
  teamId: string;
  subjectId: string;
  tookPart: boolean;
};

/** Why confirming is not possible yet for a team, or null when it is open. */
export type ConfirmingClosedReason = "NOT_STARTED" | "WEEKEND_NOT_OVER";

/** Shared by the service and the query so the page and the rule never disagree. */
export function confirmingClosedReason(
  team: { status: "FORMING" | "STARTED" | "SHIPPED"; weekendDate: Date },
  now: Date,
): ConfirmingClosedReason | null {
  if (team.status === "FORMING") return "NOT_STARTED";
  if (now.getTime() < weekendEnd(team.weekendDate).getTime()) return "WEEKEND_NOT_OVER";
  return null;
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "P2002";
}

/**
 * Records whether `subjectId` took part in the team's weekend, as seen by `actorId`.
 * Rules (docs/PLAN.md §4): actor is a member (read from the DB); subject is another
 * member; team started; weekend ended; once per (team, confirmer, subject).
 * The DB backs the last two with unique(teamId, confirmerId, subjectId) and
 * CHECK (confirmerId <> subjectId).
 */
export async function confirmParticipation(
  actorId: string,
  input: unknown,
  deps: Deps,
): Promise<Result<ParticipationConfirmationDto>> {
  const parsed = confirmParticipationSchema.safeParse(input);
  if (!parsed.success) return fromZodError(parsed.error);
  const { teamId, subjectId, tookPart } = parsed.data;

  const team = await db.team.findUnique({
    where: { id: teamId },
    select: {
      status: true,
      idea: { select: { weekendDate: true } },
      members: { select: { userId: true } },
    },
  });
  if (!team) return err("NOT_FOUND", "That team does not exist.");

  const memberIds = new Set(team.members.map((m) => m.userId));
  if (!memberIds.has(actorId)) return err("FORBIDDEN", "Only members of this team can confirm participation.");
  if (subjectId === actorId) return err("RULE_VIOLATION", "You cannot confirm your own participation.");
  if (!memberIds.has(subjectId)) return err("RULE_VIOLATION", "That person is not a member of this team.");

  const closed = confirmingClosedReason({ status: team.status, weekendDate: team.idea.weekendDate }, deps.now());
  if (closed === "NOT_STARTED") {
    return err("RULE_VIOLATION", "This team never started, so there is nothing to confirm.");
  }
  if (closed === "WEEKEND_NOT_OVER") {
    return err("RULE_VIOLATION", "You can confirm participation once the weekend is over.");
  }

  const already = await db.participationConfirmation.findUnique({
    where: { teamId_confirmerId_subjectId: { teamId, confirmerId: actorId, subjectId } },
    select: { id: true },
  });
  if (already) return err("CONFLICT", "You have already answered for this teammate.");

  try {
    const created = await db.participationConfirmation.create({
      data: { teamId, confirmerId: actorId, subjectId, tookPart },
      select: { id: true, teamId: true, subjectId: true, tookPart: true },
    });
    return ok(created);
  } catch (error) {
    // A duplicate that raced past the check above.
    if (isUniqueViolation(error)) return err("CONFLICT", "You have already answered for this teammate.");
    return translateOrThrow(error);
  }
}
