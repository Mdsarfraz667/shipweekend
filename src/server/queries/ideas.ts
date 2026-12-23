import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { IDEAS_PAGE_SIZE } from "@/config/ideas";
import { parseIsoDate, startOfUtcDay } from "@/lib/dates";
import { searchWords, type IdeaFilters } from "@/lib/ideas-filters";
import { isPlausibleId } from "@/lib/record-id";
import { db } from "@/server/db";
import type { Deps } from "@/server/deps";

export type IdeaCard = {
  id: string;
  title: string;
  problem: string;
  stack: string[];
  weekendDate: Date;
  openRoles: string[];
  memberCount: number;
};

export type IdeaPage = {
  items: IdeaCard[];
  total: number;
  /** The page actually shown (requested page clamped to 1..totalPages). */
  page: number;
  totalPages: number;
  pageSize: number;
};

/** Prisma's `contains` becomes ILIKE '%' || $1 || '%' without escaping, so escape LIKE wildcards ourselves. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * One search word (F-15) matches the title or the problem (ILIKE '%word%', wildcards
 * escaped) or equals a stack tag. Stack tags are stored lower-cased (normaliseStack runs
 * on every write), so comparing with the lower-cased word is case-insensitive and keeps
 * the `has` operator that GIN(stack) serves, the same way the skill filter does.
 */
function searchWordWhere(word: string): Prisma.IdeaWhereInput {
  const pattern = escapeLike(word);
  return {
    OR: [
      { title: { contains: pattern, mode: "insensitive" } },
      { problem: { contains: pattern, mode: "insensitive" } },
      { stack: { has: word.toLowerCase() } },
    ],
  };
}

/** Prisma filter for browse; see docs/notes/05-browse.md for which index serves which part. */
export function browseWhere(filters: IdeaFilters, now: Date): Prisma.IdeaWhereInput {
  const today = startOfUtcDay(now);
  const from = filters.from ? parseIsoDate(filters.from) : null;
  const to = filters.to ? parseIsoDate(filters.to) : null;
  const lowerBound = from && from > today ? from : today;
  const words = searchWords(filters.q);

  // Browse lists ideas that can still take a teammate: idea OPEN, team still FORMING
  // (join requests to a started team are refused) and at least one unfilled role slot.
  // Missed ideas (F-18: weekend over, team never started) are out too: a weekend that is
  // over has a Saturday before today, so the lower bound already excludes them.
  // The role filter narrows "some unfilled slot" to one whose name matches.
  const openSlot: Prisma.RoleSlotWhereInput = filters.role
    ? { member: { is: null }, name: { contains: escapeLike(filters.role), mode: "insensitive" } }
    : { member: { is: null } };

  return {
    status: "OPEN",
    team: { is: { status: "FORMING" } },
    weekendDate: { gte: lowerBound, ...(to ? { lte: to } : {}) },
    // `has` compiles to `stack @> ARRAY[$1]`, an operator the GIN(stack) index supports.
    ...(filters.skill ? { stack: { has: filters.skill } } : {}),
    roleSlots: { some: openSlot },
    // Every search word must match somewhere (AND across words, OR across fields).
    ...(words.length > 0 ? { AND: words.map(searchWordWhere) } : {}),
  };
}

/**
 * Ideas looking for teammates (see browseWhere) from today (UTC) on, soonest weekend
 * first then newest, filtered and paginated.
 * A page past the end is clamped to the last page.
 */
export async function listOpenIdeas(filters: IdeaFilters, deps: Deps): Promise<IdeaPage> {
  const where = browseWhere(filters, deps.now());
  const total = await db.idea.count({ where });
  const totalPages = Math.max(1, Math.ceil(total / IDEAS_PAGE_SIZE));
  const page = Math.min(Math.max(1, filters.page), totalPages);

  const rows = await db.idea.findMany({
    where,
    orderBy: [{ weekendDate: "asc" }, { createdAt: "desc" }, { id: "asc" }],
    skip: (page - 1) * IDEAS_PAGE_SIZE,
    take: IDEAS_PAGE_SIZE,
    select: {
      id: true,
      title: true,
      problem: true,
      stack: true,
      weekendDate: true,
      team: { select: { memberCount: true } },
      roleSlots: { where: { member: { is: null } }, orderBy: { position: "asc" }, select: { name: true } },
    },
  });

  const items = rows.map((row) => ({
    id: row.id,
    title: row.title,
    problem: row.problem,
    stack: row.stack,
    weekendDate: row.weekendDate,
    openRoles: row.roleSlots.map((slot) => slot.name),
    memberCount: row.team?.memberCount ?? 1,
  }));
  return { items, total, page, totalPages, pageSize: IDEAS_PAGE_SIZE };
}

export type IdeaDetail = NonNullable<Awaited<ReturnType<typeof getIdeaDetail>>>;

/** Everything the public detail page shows; null for an unknown id. */
export async function getIdeaDetail(ideaId: string) {
  if (!isPlausibleId(ideaId)) return null;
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

/** A cheap check that runs before the idea page streams. Ideas are public, so it needs no viewer. */
export async function ideaExists(ideaId: string): Promise<boolean> {
  if (!isPlausibleId(ideaId)) return false;
  return (await db.idea.findUnique({ where: { id: ideaId }, select: { id: true } })) !== null;
}

/** False for an unknown idea and for someone else's alike, so the caller cannot tell them apart. */
export async function isIdeaOwner(ideaId: string, userId: string): Promise<boolean> {
  if (!isPlausibleId(ideaId)) return false;
  return (await db.idea.findFirst({ where: { id: ideaId, ownerId: userId }, select: { id: true } })) !== null;
}

/** True while the owner may still edit or close (idea OPEN and team FORMING). Mirrors the service rule. */
export function isEditable(idea: Pick<IdeaDetail, "status" | "team">): boolean {
  return idea.status === "OPEN" && idea.team?.status === "FORMING";
}
