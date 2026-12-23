import Link from "next/link";
import { Badge } from "@/components/ui";
import { toIsoDate } from "@/lib/dates";
import type { TeamPage } from "@/server/queries/teams";
import { formatTimestamp, formatWeekendDate } from "@/lib/format-date";
import { TEAM_STATUS_LABEL } from "@/lib/team-phase";
import { STATUS_TONE } from "./format";

type TeamHeaderProps = { idea: TeamPage["idea"]; team: TeamPage["team"] };

export function TeamHeader({ idea, team }: TeamHeaderProps) {
  return (
    <header className="space-y-3">
      <p className="font-mono text-sm font-semibold uppercase tracking-widest text-accent-ink">Team page</p>
      <h1 className="break-words text-2xl sm:text-3xl">
        <Link href={`/ideas/${idea.id}`} className="text-ink underline-offset-4 hover:underline">
          {idea.title}
        </Link>
      </h1>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-ink-muted">
        <Badge tone={STATUS_TONE[team.displayStatus]}>
          <span className="sr-only">Status: </span>
          {TEAM_STATUS_LABEL[team.displayStatus]}
        </Badge>
        <span>
          Weekend of{" "}
          <time dateTime={toIsoDate(idea.weekendDate)} className="font-mono text-ink">
            {formatWeekendDate(idea.weekendDate)}
          </time>
        </span>
        <span className="font-semibold text-ink" data-testid="team-countdown">
          {team.countdown.sentence}
        </span>
        {team.startedAt ? (
          <span>
            Started <time dateTime={team.startedAt.toISOString()}>{formatTimestamp(team.startedAt)}</time>
          </span>
        ) : null}
      </div>
      {team.demoDue ? (
        <p className="text-sm font-semibold text-ink" data-testid="demo-due">
          {team.demoDue}
        </p>
      ) : null}
      {idea.stack.length > 0 ? (
        <ul aria-label="Stack" className="flex flex-wrap gap-2">
          {idea.stack.map((item) => (
            <li key={item}>
              <Badge className="[overflow-wrap:anywhere]">{item}</Badge>
            </li>
          ))}
        </ul>
      ) : null}
    </header>
  );
}
