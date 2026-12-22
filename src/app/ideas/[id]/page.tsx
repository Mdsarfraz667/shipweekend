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
import { formatWeekendDate } from "@/lib/format-date";
import { ideaAvailability } from "@/lib/idea-availability";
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
  const availability = ideaAvailability(
    { ...idea, openSlots: idea.roleSlots.filter((slot) => slot.member === null).length },
    getDeps().now(),
  );

  return (
    <article className="mx-auto max-w-3xl space-y-8" aria-labelledby="idea-title">
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <IdeaStatusBadge availability={availability} />
          <p className="font-mono text-sm font-semibold text-ink-muted">
            Weekend of <time dateTime={idea.weekendDate.toISOString().slice(0, 10)}>{formatWeekendDate(idea.weekendDate)}</time>
          </p>
        </div>
        <h1 id="idea-title" className="text-2xl sm:text-3xl">
          {idea.title}
        </h1>
        <p>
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
        <p className="whitespace-pre-line">{idea.problem}</p>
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

      <IdeaFitSection ideaId={idea.id} viewerId={user?.id ?? null} />

      <JoinSection ideaId={idea.id} />

      {isOwner ? <OwnerControls ideaId={idea.id} editable={isEditable(idea)} /> : null}
    </article>
  );
}
