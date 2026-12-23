import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { toFormValues } from "@/components/profile/form-values";
import { GateSlot } from "@/components/profile/gate-slot";
import { ProfileForm } from "@/components/profile/profile-form";
import { EmailPreferenceForm } from "@/components/settings/email-preference-form";
import { Card } from "@/components/ui";
import { timeZones } from "@/config/profile";
import { requireUser } from "@/server/auth/session";
import { getGateView } from "@/server/gate/check";
import { getEditableProfile, getEmailSettings } from "@/server/queries/profile";

export const metadata: Metadata = { title: "Profile settings" };

export default async function ProfileSettingsPage() {
  const user = await requireUser("/settings/profile");
  const profile = await getEditableProfile(user.id);
  const emailSettings = await getEmailSettings(user.id);
  if (!profile || !emailSettings) redirect("/signin");

  const isComplete = profile.profileCompletedAt !== null;
  // Users the gate refuses are sent here to see their numbers, so put the panel first for them.
  const gate = await getGateView(user.id, new Date());
  const gateFirst = gate?.status !== "PASSED";
  const publicPath = profile.username ? `/u/${encodeURIComponent(profile.username)}` : null;

  const gatePanel = <GateSlot key="gate-panel" />;
  const profileSection = (
    <section key="profile-form" aria-labelledby="profile-form-heading">
      <Card className="space-y-4">
        <h2 id="profile-form-heading" className="text-xl">
          Your developer profile
        </h2>
        <ProfileForm
          initialValues={toFormValues(profile)}
          timeZones={timeZones()}
          intent="settings"
          submitLabel="Save profile"
        />
      </Card>
    </section>
  );
  const emailSection = (
    <section key="email-settings" aria-labelledby="email-settings-heading">
      <Card className="space-y-4">
        <h2 id="email-settings-heading" className="text-xl">
          Emails
        </h2>
        <p className="text-ink-muted [overflow-wrap:anywhere]">
          {emailSettings.email
            ? `Emails go to ${emailSettings.email}, the address from your GitHub account.`
            : "We have no email address from your GitHub account, so no emails are sent."}
        </p>
        <EmailPreferenceForm enabled={emailSettings.emailNotifications} />
      </Card>
    </section>
  );

  return (
    <div className="mx-auto max-w-2xl space-y-8">
      <div className="space-y-2">
        <h1 className="text-2xl">Profile settings</h1>
        <p className="text-ink-muted">
          Signed in as <strong className="text-ink">{user.username ?? user.name}</strong>.
          {publicPath && isComplete ? (
            <>
              {" "}
              <Link href={publicPath}>View your public profile</Link>
            </>
          ) : null}
        </p>
      </div>

      {isComplete ? null : (
        <p className="rounded-lg border border-warning bg-warning-soft p-4 text-warning">
          <strong>Complete your profile</strong> so teams can see your skills and when you can build.
        </p>
      )}

      {/*
        Keyed siblings in one array: when a re-check passes and the panel moves below the
        form, React moves it instead of remounting it, so the re-check message survives.
      */}
      {gateFirst ? [gatePanel, profileSection, emailSection] : [profileSection, gatePanel, emailSection]}
    </div>
  );
}
