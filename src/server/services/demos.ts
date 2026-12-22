import "server-only";
import { z } from "zod";
import { DEMO_LIMITS, isAllowedDemoUrl } from "@/config/demos";
import { weekendEnd } from "@/lib/dates";
import { db } from "@/server/db";
import type { Deps } from "@/server/deps";
import { err, fromZodError, ok, type Result } from "@/server/result";
import { notify } from "@/server/services/notifications";

const URL_ERROR = `Enter a full https:// link (at most ${DEMO_LIMITS.urlMaxLength} characters).`;

function httpsUrl(requiredMessage: string) {
  return z
    .string({ error: requiredMessage })
    .trim()
    .min(1, { error: requiredMessage })
    .refine(isAllowedDemoUrl, { error: URL_ERROR });
}

/** Server-side validation for a demo submission (feature 8). */
export const demoInputSchema = z.object({
  teamId: z.string({ error: "Missing team." }).trim().min(1, { error: "Missing team." }),
  liveUrl: httpsUrl("Add the link to the live demo."),
  repoUrl: httpsUrl("Add the link to the repository."),
  description: z
    .string({ error: "Describe what you built." })
    .trim()
    .min(DEMO_LIMITS.descriptionMin, {
      error: `Write at least ${DEMO_LIMITS.descriptionMin} characters.`,
    })
    .max(DEMO_LIMITS.descriptionMax, {
      error: `Keep it to ${DEMO_LIMITS.descriptionMax} characters or fewer.`,
    }),
  // Empty / missing → null (no screenshot).
  screenshotUrl: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    httpsUrl("Add a screenshot link or leave it empty.").optional(),
  ),
});

export type DemoInput = z.input<typeof demoInputSchema>;

export type TeamStatusValue = "FORMING" | "STARTED" | "SHIPPED";

/**
 * Why a user may or may not edit a team's demo right now.
 * - "edit": a member of a STARTED/SHIPPED team before the weekend closes
 * - "not-member": not on the team (or signed out)
 * - "not-started": member, but the team is still FORMING
 * - "closed": member, but `now` is at or after Monday 00:00 UTC after the weekend
 */
export type DemoEditability = "edit" | "not-member" | "not-started" | "closed";

/** Pure rule shared by the service (enforcement) and DemoSection (display). */
export function demoEditability(options: {
  isMember: boolean;
  status: TeamStatusValue;
  weekendDate: Date;
  now: Date;
}): DemoEditability {
  if (!options.isMember) return "not-member";
  if (options.status === "FORMING") return "not-started";
  if (options.now.getTime() >= weekendEnd(options.weekendDate).getTime()) return "closed";
  return "edit";
}

const EDITABILITY_ERRORS = {
  "not-member": { code: "FORBIDDEN", message: "Only team members can submit the demo." },
  "not-started": { code: "RULE_VIOLATION", message: "The team has to start before it can submit a demo." },
  closed: { code: "RULE_VIOLATION", message: "The weekend has closed, so the demo can no longer be changed." },
} as const;

/**
 * Creates or updates the team's single demo (upsert on teamId).
 *
 * Rules: actor is a member (read from the database), team is STARTED or
 * SHIPPED, and `deps.now()` is before `weekendEnd(idea.weekendDate)`.
 * The first submit marks the team SHIPPED and sets shippedAt in the same
 * transaction; later edits keep the original shippedAt and submitter.
 * The team row is locked (FOR UPDATE) so two members submitting at the same
 * moment are serialised instead of racing on the unique teamId.
 */
export async function submitDemo(
  actorId: string,
  input: DemoInput,
  deps: Deps,
): Promise<Result<{ demoId: string }>> {
  const parsed = demoInputSchema.safeParse(input);
  if (!parsed.success) return fromZodError(parsed.error);
  const { teamId, liveUrl, repoUrl, description, screenshotUrl } = parsed.data;
  const now = deps.now();

  return db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "Team" WHERE id = ${teamId} FOR UPDATE`;
    if (locked.length === 0) return err<{ demoId: string }>("NOT_FOUND", "That team does not exist.");

    const team = await tx.team.findUniqueOrThrow({
      where: { id: teamId },
      select: {
        status: true,
        ideaId: true,
        idea: { select: { weekendDate: true } },
        members: { where: { userId: actorId }, select: { id: true } },
      },
    });

    const editability = demoEditability({
      isMember: team.members.length > 0,
      status: team.status,
      weekendDate: team.idea.weekendDate,
      now,
    });
    if (editability !== "edit") {
      const { code, message } = EDITABILITY_ERRORS[editability];
      return err<{ demoId: string }>(code, message);
    }

    const fields = { liveUrl, repoUrl, description, screenshotUrl: screenshotUrl ?? null };
    const demo = await tx.demo.upsert({
      where: { teamId },
      create: { teamId, submittedById: actorId, ...fields },
      update: fields,
      select: { id: true },
    });

    // First submit (the team is not SHIPPED yet): ship it and tell the other members. Edits do neither.
    if (team.status !== "SHIPPED") {
      await tx.team.update({ where: { id: teamId }, data: { status: "SHIPPED", shippedAt: now } });
      const members = await tx.teamMember.findMany({ where: { teamId }, select: { userId: true } });
      await notify(
        tx,
        members.map((member) => ({
          userId: member.userId,
          type: "DEMO_SUBMITTED" as const,
          actorId,
          ideaId: team.ideaId,
          teamId,
        })),
        now,
      );
    }
    return ok({ demoId: demo.id });
  });
}
