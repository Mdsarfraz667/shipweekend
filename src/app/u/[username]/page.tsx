import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { Avatar } from "@/components/layout/avatar";
import { Reliability } from "@/components/profile/reliability";
import { ShippedProjects } from "@/components/profile/shipped-projects";
import { VerifiedBadge } from "@/components/gate";
import { Badge, ButtonLink, Card } from "@/components/ui";
import { AVAILABILITY_LABELS, EXPERIENCE_LEVEL_LABELS, skillLabel } from "@/config/profile";
import { getCurrentUser } from "@/server/auth/session";
import { getPublicProfile, type PublicProfile } from "@/server/queries/profile";
import { getProfileUserId } from "./profile-user-id";

const AVATAR_SIZE = 96;
const DESCRIPTION_MAX = 160;

function displayName(profile: PublicProfile): string {
  return profile.name ?? profile.username;
}

function describe(profile: PublicProfile): string {
  if (profile.bio) {
    return profile.bio.length > DESCRIPTION_MAX ? `${profile.bio.slice(0, DESCRIPTION_MAX - 1)}…` : profile.bio;
  }
  return `${displayName(profile)} builds weekend projects on ShipWeekend.`;
}

export async function generateMetadata({ params }: PageProps<"/u/[username]">): Promise<Metadata> {
  const { username } = await params;
  const profile = await getPublicProfile(username);
  if (!profile) return { title: "Developer not found" };

  const title = `${displayName(profile)} (@${profile.username})`;
  const description = describe(profile);
  return {
    title,
    description,
    alternates: { canonical: `/u/${profile.username}` },
    openGraph: {
      type: "profile",
      title,
      description,
      username: profile.username,
      ...(profile.image ? { images: [{ url: profile.image, alt: "" }] } : {}),
    },
  };
}

function Detail({ term, value }: { term: string; value: string | null }) {
  return (
    <div>
      <dt className="text-sm font-semibold text-ink-muted">{term}</dt>
      <dd className="mt-0.5 font-semibold">{value ?? "Not set"}</dd>
    </div>
  );
}

export default async function PublicProfilePage({ params }: PageProps<"/u/[username]">) {
  const { username } = await params;
  const profile = await getPublicProfile(username);
  if (!profile) notFound();
  // GitHub logins are case-insensitive: one canonical URL per developer.
  if (profile.username !== username) permanentRedirect(`/u/${encodeURIComponent(profile.username)}`);

  const [viewer, userId] = await Promise.all([getCurrentUser(), getProfileUserId(profile.username)]);
  if (!userId) notFound();
  const isOwner = viewer?.username === profile.username;
  const name = displayName(profile);

  return (
    <div className="space-y-10">
      <Card className="flex flex-col gap-6 sm:flex-row sm:items-start">
        <Avatar name={name} image={profile.image} size={AVATAR_SIZE} />
        <div className="min-w-0 flex-1 space-y-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h1 className="text-2xl break-words">{name}</h1>
            {profile.verified ? (
              <span data-testid="verified-badge" className="inline-flex">
                <VerifiedBadge />
              </span>
            ) : null}
          </div>
          <p className="font-mono text-sm text-ink-muted">@{profile.username}</p>
          {profile.bio ? (
            <p className="max-w-prose whitespace-pre-line break-words">{profile.bio}</p>
          ) : (
            <p className="text-ink-muted">No bio yet.</p>
          )}
          {isOwner ? (
            <ButtonLink href="/settings/profile" variant="secondary" size="sm">
              Edit profile
            </ButtonLink>
          ) : null}
        </div>
      </Card>

      <section aria-labelledby="about-heading" className="space-y-4">
        <h2 id="about-heading" className="text-xl">
          About
        </h2>
        <dl className="grid gap-4 sm:grid-cols-3">
          <Detail
            term="Experience"
            value={profile.experienceLevel ? EXPERIENCE_LEVEL_LABELS[profile.experienceLevel] : null}
          />
          <Detail term="Time zone" value={profile.timezone ? profile.timezone.replaceAll("_", " ") : null} />
          <Detail
            term="Weekend availability"
            value={profile.availability ? AVAILABILITY_LABELS[profile.availability] : null}
          />
        </dl>
        <div>
          <h3 className="text-sm font-semibold text-ink-muted">Skills</h3>
          {profile.skills.length > 0 ? (
            <ul className="mt-2 flex flex-wrap gap-2" aria-label="Skills">
              {profile.skills.map((skill) => (
                <li key={skill}>
                  <Badge tone="accent" className="text-sm">
                    {skillLabel(skill)}
                  </Badge>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-ink-muted">No skills listed yet.</p>
          )}
        </div>
      </section>

      <ShippedProjects userId={userId} />
      <Reliability userId={userId} />
    </div>
  );
}
