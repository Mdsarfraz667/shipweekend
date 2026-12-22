import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { toFormValues } from "@/components/profile/form-values";
import { ProfileForm } from "@/components/profile/profile-form";
import { Card } from "@/components/ui";
import { timeZones } from "@/config/profile";
import { safeCallbackUrl } from "@/lib/safe-redirect";
import { requireUser } from "@/server/auth/session";
import { getEditableProfile } from "@/server/queries/profile";

export const metadata: Metadata = { title: "Set up your profile" };

/** Where to send someone who already finished onboarding. */
function completedDestination(rawNext: string | undefined): string {
  if (rawNext === undefined) return "/settings/profile";
  const next = safeCallbackUrl(rawNext, "/");
  return next.startsWith("/onboarding") ? "/settings/profile" : next;
}

export default async function OnboardingPage({ searchParams }: PageProps<"/onboarding">) {
  const user = await requireUser();
  const { next: raw } = await searchParams;
  const rawNext = Array.isArray(raw) ? raw[0] : raw;

  const profile = await getEditableProfile(user.id);
  if (!profile) redirect("/signin");
  if (profile.profileCompletedAt) redirect(completedDestination(rawNext));

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <p className="font-mono text-sm text-accent">Step 1 of 1</p>
        <h1 className="mt-1 text-2xl">Set up your developer profile</h1>
        <p className="mt-2 text-ink-muted">
          Teams use this to decide who to build with. You can change it any time in your profile settings.
        </p>
      </div>
      <Card>
        <ProfileForm
          initialValues={toFormValues(profile)}
          timeZones={timeZones()}
          intent="onboarding"
          next={safeCallbackUrl(rawNext, "/")}
          submitLabel="Save and continue"
        />
      </Card>
    </div>
  );
}
