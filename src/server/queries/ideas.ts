import "server-only";
import { db } from "@/server/db";

export type IdeaDetail = NonNullable<Awaited<ReturnType<typeof getIdeaDetail>>>;

/** Everything the public detail page shows; null for an unknown id. */
export async function getIdeaDetail(ideaId: string) {
  return db.idea.findUnique({
    where: { id: ideaId },
    select: {
      id: true,
      ownerId: true,
      title: true,
      problem: true,
      stack: true,
      weekendDate: true,
      status: true,
      createdAt: true,
      owner: { select: { username: true, name: true } },
      team: { select: { id: true, status: true, memberCount: true } },
      roleSlots: {
        orderBy: { position: "asc" },
        select: {
          id: true,
          name: true,
          member: { select: { user: { select: { username: true, name: true } } } },
          _count: { select: { joinRequests: true } },
        },
      },
    },
  });
}

/** True while the owner may still edit or close (idea OPEN and team FORMING). Mirrors the service rule. */
export function isEditable(idea: Pick<IdeaDetail, "status" | "team">): boolean {
  return idea.status === "OPEN" && idea.team?.status === "FORMING";
}
