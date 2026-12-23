import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { IdeaStatusBadge } from "@/components/ideas/idea-status-badge";
import { JoinSection } from "@/components/ideas/join-section";
import { OwnerControls } from "@/components/ideas/owner-controls";
import { RoleSlotList } from "@/components/ideas/role-slot-list";
import { StackTags } from "@/components/ideas/stack-tags";
import { TeamSummary } from "@/components/ideas/team-summary";
import { IdeaFitSection } from "@/components/matching/idea-fit-section";
import { weekendCountdown } from "@/lib/countdown";
import { formatWeekendDate } from "@/lib/format-date";
import { ideaAvailability } from "@/lib/idea-availability";
import { isMissed } from "@/lib/missed-weekend";
import { getCurrentUser } from "@/server/auth/session";
import { getDeps } from "@/server/deps";
import { getIdeaDetail, isEditable } from "@/server/queries/ideas";

const loadIdea = cache(getIdeaDetail);

export async function generateMetadata({ params }: PageProps<"/ideas/[id]">): Promise<Metadata> {
  const idea = await loadIdea((await params).id);
  return { title: idea?.title ?? "Idea not found" };
}

export default async function IdeaPage({ params }: PageProps<"/ideas/[id]">) {
  const { id } = await params;
  const [idea, user] = await Promise.all([loadIdea(id), getCurrentUser()]);
  if (!idea) notFound();

  const isOwner = user?.id === idea.ownerId;
  const ownerName = idea.owner.name ?? idea.owner.username ?? "Unknown";
  const now = getDeps().now();
  const availability = ideaAvailability(
    { ...idea, openSlots: idea.roleSlots.filter((slot) => slot.member === null).length },
    now,
  );
  const missed = isMissed({ ...idea, teamStatus: idea.team?.status ?? null }, now);
  // A closed idea will not run, so it gets no "Starts in…" — only "Ended…" once the date has passed.
  const countdown = weekendCountdown(idea.weekendDate, now);
  const showCountdown = availability !== "CLOSED" || countdown.phase === "after";

  return (
    <article className="mx-auto max-w-3xl space-y-8" aria-labelledby="idea-title">
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <IdeaStatusBadge availability={availability} />
          <p className="font-mono text-sm font-semibold text-ink-muted">
            Weekend of <time dateTime={idea.weekendDate.toISOString().slice(0, 10)}>{formatWeekendDate(idea.weekendDate)}</time>
          </p>
          {showCountdown ? (
            <p className="text-sm font-semibold text-ink" data-testid="idea-countdown">
              {countdown.sentence}
            </p>
          ) : null}
        </div>
        <h1 id="idea-title" className="text-2xl [overflow-wrap:anywhere] sm:text-3xl">
          {idea.title}
        </h1>
        <p className="[overflow-wrap:anywhere]">
          Posted by{" "}
          {idea.owner.username ? (
            <Link href={`/u/${encodeURIComponent(idea.owner.username)}`}>{ownerName}</Link>
          ) : (
            ownerName
          )}
        </p>
      </header>

      <section aria-labelledby="problem-title" className="space-y-2">
        <h2 id="problem-title" className="text-lg">
          The problem
        </h2>
        <p className="whitespace-pre-line [overflow-wrap:anywhere]">{idea.problem}</p>
      </section>

      <section aria-labelledby="stack-title" className="space-y-2">
        <h2 id="stack-title" className="text-lg">
          Stack
        </h2>
        <StackTags stack={idea.stack} />
      </section>

      <section aria-labelledby="roles-title" className="space-y-3">
        <h2 id="roles-title" className="text-lg">
          Roles
        </h2>
        <TeamSummary team={idea.team} />
        <RoleSlotList slots={idea.roleSlots} acceptingRequests={availability === "OPEN"} />
      </section>

      {/* Nobody can ask for a role on a missed idea, so "how you fit" would be misleading. */}
      {missed ? null : <IdeaFitSection ideaId={idea.id} viewerId={user?.id ?? null} />}

      <JoinSection ideaId={idea.id} />

      {isOwner ? <OwnerControls ideaId={idea.id} title={idea.title} editable={isEditable(idea)} canReschedule={missed} /> : null}
    </article>
  );
}
