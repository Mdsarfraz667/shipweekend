import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { DEMO_GALLERY_PAGE_SIZE } from "@/config/demos";
import { isPlausibleId } from "@/lib/record-id";
import { db } from "@/server/db";
import type { TeamStatusValue } from "@/server/services/demos";

/** Public data about a team member. Never includes email or gate data. */
export type DemoMember = {
  username: string | null;
  name: string | null;
  image: string | null;
  /** Role slot name, "Owner" for the idea owner, otherwise "Member". */
  role: string;
};

/** A shipped demo as shown in the gallery and on the detail page. */
export type DemoView = {
  id: string;
  teamId: string;
  liveUrl: string;
  repoUrl: string;
  description: string;
  screenshotUrl: string | null;
  createdAt: Date;
  shippedAt: Date | null;
  title: string;
  stack: string[];
  weekendDate: Date;
  members: DemoMember[];
};

export type DemoGalleryPage = {
  items: DemoView[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

const OWNER_ROLE = "Owner";
const MEMBER_ROLE = "Member";

const memberSelect = {
  isOwner: true,
  roleSlot: { select: { name: true } },
  user: { select: { username: true, name: true, image: true } },
} satisfies Prisma.TeamMemberSelect;

type MemberRow = Prisma.TeamMemberGetPayload<{ select: typeof memberSelect }>;

export function memberRole(member: { isOwner: boolean; roleSlot: { name: string } | null }): string {
  if (member.roleSlot) return member.roleSlot.name;
  return member.isOwner ? OWNER_ROLE : MEMBER_ROLE;
}

function toDemoMember(member: MemberRow): DemoMember {
  return { ...member.user, role: memberRole(member) };
}

const demoSelect = {
  id: true,
  teamId: true,
  liveUrl: true,
  repoUrl: true,
  description: true,
  screenshotUrl: true,
  createdAt: true,
  team: {
    select: {
      shippedAt: true,
      idea: { select: { title: true, stack: true, weekendDate: true } },
      members: { select: memberSelect, orderBy: [{ isOwner: "desc" }, { joinedAt: "asc" }, { id: "asc" }] },
    },
  },
} satisfies Prisma.DemoSelect;

type DemoRow = Prisma.DemoGetPayload<{ select: typeof demoSelect }>;

function toDemoView(row: DemoRow): DemoView {
  const { team, ...demo } = row;
  return {
    ...demo,
    shippedAt: team.shippedAt,
    title: team.idea.title,
    stack: team.idea.stack,
    weekendDate: team.idea.weekendDate,
    members: team.members.map(toDemoMember),
  };
}

/** Only demos whose team is SHIPPED are public. */
const SHIPPED_DEMO: Prisma.DemoWhereInput = { team: { status: "SHIPPED" } };

/** Gallery page: shipped teams with a demo, newest demo first. `page` is 1-based. */
export async function getDemoGallery(
  page: number,
  pageSize: number = DEMO_GALLERY_PAGE_SIZE,
): Promise<DemoGalleryPage> {
  const safePage = Number.isInteger(page) && page > 0 ? page : 1;
  const [total, rows] = await Promise.all([
    db.demo.count({ where: SHIPPED_DEMO }),
    db.demo.findMany({
      where: SHIPPED_DEMO,
      select: demoSelect,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (safePage - 1) * pageSize,
      take: pageSize,
    }),
  ]);
  return {
    items: rows.map(toDemoView),
    page: safePage,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

/** True when `getDemoById` would return this demo. A cheap check that runs before the page streams. */
export async function isPublicDemo(id: string): Promise<boolean> {
  if (!isPlausibleId(id)) return false;
  return (await db.demo.findFirst({ where: { id, ...SHIPPED_DEMO }, select: { id: true } })) !== null;
}

/** One shipped demo, or null when the id is unknown or the team has not shipped. */
export async function getDemoById(id: string): Promise<DemoView | null> {
  if (!isPlausibleId(id)) return null;
  const row = await db.demo.findFirst({ where: { id, ...SHIPPED_DEMO }, select: demoSelect });
  return row ? toDemoView(row) : null;
}

export type ShippedProject = {
  demoId: string;
  teamId: string;
  title: string;
  stack: string[];
  liveUrl: string;
  repoUrl: string;
  screenshotUrl: string | null;
  weekendDate: Date;
  shippedAt: Date | null;
  /** The user's role on that team. */
  role: string;
};

/** Demos of SHIPPED teams the user is a member of, newest first, with the user's role. */
export async function getShippedProjectsForUser(userId: string): Promise<ShippedProject[]> {
  const memberships = await db.teamMember.findMany({
    where: { userId, team: { status: "SHIPPED", demo: { isNot: null } } },
    select: {
      isOwner: true,
      roleSlot: { select: { name: true } },
      team: {
        select: {
          id: true,
          shippedAt: true,
          idea: { select: { title: true, stack: true, weekendDate: true } },
          demo: { select: { id: true, liveUrl: true, repoUrl: true, screenshotUrl: true } },
        },
      },
    },
    orderBy: [{ team: { shippedAt: "desc" } }, { id: "desc" }],
  });

  return memberships.flatMap(({ team, ...membership }) =>
    team.demo
      ? [
          {
            demoId: team.demo.id,
            teamId: team.id,
            title: team.idea.title,
            stack: team.idea.stack,
            liveUrl: team.demo.liveUrl,
            repoUrl: team.demo.repoUrl,
            screenshotUrl: team.demo.screenshotUrl,
            weekendDate: team.idea.weekendDate,
            shippedAt: team.shippedAt,
            role: memberRole(membership),
          },
        ]
      : [],
  );
}

export type TeamDemoContext = {
  teamId: string;
  status: TeamStatusValue;
  weekendDate: Date;
  isMember: boolean;
  demo: {
    id: string;
    liveUrl: string;
    repoUrl: string;
    description: string;
    screenshotUrl: string | null;
    updatedAt: Date;
  } | null;
};

/** What DemoSection needs: team status, weekend, whether `userId` is a member, and the demo. */
export async function getTeamDemoContext(teamId: string, userId: string | null): Promise<TeamDemoContext | null> {
  const team = await db.team.findUnique({
    where: { id: teamId },
    select: {
      id: true,
      status: true,
      idea: { select: { weekendDate: true } },
      members: { where: { userId: userId ?? undefined }, select: { id: true }, take: 1 },
      demo: {
        select: { id: true, liveUrl: true, repoUrl: true, description: true, screenshotUrl: true, updatedAt: true },
      },
    },
  });
  if (!team) return null;
  return {
    teamId: team.id,
    status: team.status,
    weekendDate: team.idea.weekendDate,
    isMember: userId !== null && team.members.length > 0,
    demo: team.demo,
  };
}
