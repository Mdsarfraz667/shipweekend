import "server-only";
import { teamLiveVersion, type TeamLiveSnapshot } from "@/lib/live-version";
import { db } from "@/server/db";

type SnapshotRow = {
  status: string;
  goal: string | null;
  repoUrl: string | null;
  teamUpdatedAt: Date;
  startedAt: Date | null;
  shippedAt: Date | null;
  memberCount: number;
  memberRows: number;
  memberNewest: Date | null;
  taskCount: number;
  taskDone: number;
  taskNewest: Date | null;
  taskFingerprint: string;
  updateCount: number;
  updateNewest: Date | null;
  repoEventCount: number;
  repoEventNewest: Date | null;
  demoUpdatedAt: Date | null;
};

/**
 * Everything the live stream watches for one team, in ONE query (F-17, D-025).
 * Each child table is read through its teamId index. The chat link is not selected:
 * a change to it moves `Team.updatedAt`. The task fingerprint is an md5 over
 * "id:done:assignee" of the team's tasks, so a tick or a reassignment changes it.
 * Returns null for an unknown team.
 */
export async function getTeamLiveSnapshot(teamId: string): Promise<TeamLiveSnapshot | null> {
  const rows = await db.$queryRaw<SnapshotRow[]>`
    SELECT t.status::text AS "status", t.goal AS "goal", t."repoUrl" AS "repoUrl",
           t."updatedAt" AS "teamUpdatedAt", t."startedAt" AS "startedAt", t."shippedAt" AS "shippedAt",
           t."memberCount" AS "memberCount",
           m.n AS "memberRows", m.newest AS "memberNewest",
           k.n AS "taskCount", k.done AS "taskDone", k.newest AS "taskNewest", k.fp AS "taskFingerprint",
           u.n AS "updateCount", u.newest AS "updateNewest",
           r.n AS "repoEventCount", r.newest AS "repoEventNewest",
           d."updatedAt" AS "demoUpdatedAt"
      FROM "Team" t
      CROSS JOIN LATERAL (SELECT count(*)::int AS n, max("joinedAt") AS newest
                            FROM "TeamMember" WHERE "teamId" = t.id) m
      CROSS JOIN LATERAL (SELECT count(*)::int AS n, (count(*) FILTER (WHERE done))::int AS done,
                                 max("createdAt") AS newest,
                                 md5(coalesce(string_agg(id || ':' || done::text || ':' || coalesce("assigneeId", ''), ',' ORDER BY id), '')) AS fp
                            FROM "Task" WHERE "teamId" = t.id) k
      CROSS JOIN LATERAL (SELECT count(*)::int AS n, max("createdAt") AS newest
                            FROM "ProgressUpdate" WHERE "teamId" = t.id) u
      CROSS JOIN LATERAL (SELECT count(*)::int AS n, max("createdAt") AS newest
                            FROM "RepoEvent" WHERE "teamId" = t.id) r
      LEFT JOIN "Demo" d ON d."teamId" = t.id
     WHERE t.id = ${teamId}`;
  const row = rows[0];
  return row ? toSnapshot(row) : null;
}

function toSnapshot(row: SnapshotRow): TeamLiveSnapshot {
  return {
    status: row.status,
    goal: row.goal,
    repoUrl: row.repoUrl,
    teamUpdatedAt: row.teamUpdatedAt,
    startedAt: row.startedAt,
    shippedAt: row.shippedAt,
    memberCount: row.memberCount,
    members: { count: row.memberRows, newest: row.memberNewest },
    tasks: { count: row.taskCount, done: row.taskDone, newest: row.taskNewest, fingerprint: row.taskFingerprint },
    updates: { count: row.updateCount, newest: row.updateNewest },
    repoEvents: { count: row.repoEventCount, newest: row.repoEventNewest },
    demoUpdatedAt: row.demoUpdatedAt,
  };
}

/** The opaque version string of one team, or null for an unknown team. */
export async function getTeamLiveVersion(teamId: string): Promise<string | null> {
  const snapshot = await getTeamLiveSnapshot(teamId);
  return snapshot ? teamLiveVersion(snapshot) : null;
}
