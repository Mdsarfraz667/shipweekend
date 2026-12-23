import { EmailPreferenceForm } from "@/components/settings/email-preference-form";
import { Card } from "@/components/ui";

type EmailSettingsSectionProps = {
  /** False when the server has no email sender, so nothing would be sent whatever the setting. */
  available: boolean;
  email: string | null;
  enabled: boolean;
};

function destination({ available, email }: EmailSettingsSectionProps): string {
  if (!available) return "Email notifications are not available yet. Your choice is saved for when they are.";
  if (!email) return "We have no email address from your GitHub account, so no emails are sent.";
  return `Emails go to ${email}, the address from your GitHub account.`;
}

/** Where emails go and the one switch for them, on /settings/profile (docs/DECISIONS.md D-033). */
export function EmailSettingsSection(props: EmailSettingsSectionProps) {
  return (
    <section aria-labelledby="email-settings-heading">
      <Card className="space-y-4">
        <h2 id="email-settings-heading" className="text-xl">
          Emails
        </h2>
        <p className="text-ink-muted [overflow-wrap:anywhere]">{destination(props)}</p>
        <EmailPreferenceForm enabled={props.enabled} />
      </Card>
    </section>
  );
}
