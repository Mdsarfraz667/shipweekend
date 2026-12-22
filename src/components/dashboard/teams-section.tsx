import Link from "next/link";
import { STATUS_TONE } from "@/components/teams/format";
import { Badge } from "@/components/ui";
import { GOAL_PREFIX } from "@/config/teams";
import { toIsoDate } from "@/lib/dates";
import { formatWeekendDate } from "@/lib/format-date";
import { TEAM_STATUS_LABEL } from "@/lib/team-phase";
import type { Capped, DashboardTeam } from "@/server/queries/dashboard";
import { DashboardEmpty, DashboardSection, EMPTY_ACTIONS, ITEM_CLASSES, MoreNote } from "./section";

/** Every team the viewer is on (owned or joined), with stage, goal, tasks, demo and the next step. */
export function TeamsSection({ teams }: { teams: Capped<DashboardTeam> }) {
  return (
    <DashboardSection id="my-teams" title="My teams" count={teams.items.length + teams.more}>
      {teams.items.length === 0 ? (
        <DashboardEmpty
          title="You are not on a team yet"
          description="Find an idea that needs your skills and ask to join."
          action={EMPTY_ACTIONS.browseIdeas}
        />
      ) : (
        <ul className="space-y-3">
          {teams.items.map((team) => (
            <TeamItem key={team.id} team={team} />
          ))}
        </ul>
      )}
      <MoreNote more={teams.more} noun="teams" />
    </DashboardSection>
  );
}

function TeamItem({ team }: { team: DashboardTeam }) {
  const titleId = `my-team-${team.id}`;
  return (
    <li aria-labelledby={titleId} className={ITEM_CLASSES}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={STATUS_TONE[team.displayStatus]}>
          <span className="sr-only">Stage: </span>
          {TEAM_STATUS_LABEL[team.displayStatus]}
        </Badge>
        <span className="text-sm text-ink-muted">
          {team.isOwner ? "You own this team" : `You are ${team.roleName}`}
        </span>
        <span className="font-mono text-sm text-ink-muted">
          <time dateTime={toIsoDate(team.idea.weekendDate)}>{formatWeekendDate(team.idea.weekendDate)}</time>
        </span>
      </div>
      <h3 id={titleId} className="mt-2 text-lg">
        <Link href={`/teams/${team.id}`}>{team.idea.title}</Link>
      </h3>
      <p className="mt-1 text-sm">
        {team.goal ? (
          <>
            <span className="text-ink-muted">{GOAL_PREFIX}</span> <strong>{team.goal}</strong>
          </>
        ) : (
          <span className="text-ink-muted">No goal yet.</span>
        )}
      </p>
      <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm">
        <div className="flex gap-1">
          <dt className="text-ink-muted">Members:</dt>
          <dd>{team.memberCount}</dd>
        </div>
        <div className="flex gap-1">
          <dt className="text-ink-muted">Tasks done:</dt>
          <dd data-testid="team-tasks">
            {team.tasksDone} of {team.tasksTotal}
          </dd>
        </div>
        <div className="flex gap-1">
          <dt className="text-ink-muted">Demo:</dt>
          <dd>{team.hasDemo ? "In" : "Not yet"}</dd>
        </div>
      </dl>
      <p className="mt-3 rounded-md bg-sunken px-3 py-2 text-sm" data-testid="next-step">
        <span className="font-semibold">Next step: </span>
        {team.next.href ? (
          <Link href={team.next.href} className="font-semibold">
            {team.next.sentence}
            <span className="sr-only"> for {team.idea.title}</span>
          </Link>
        ) : (
          team.next.sentence
        )}
      </p>
    </li>
  );
}
