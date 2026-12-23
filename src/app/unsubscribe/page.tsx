import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { Button, Card } from "@/components/ui";
import { UNSUBSCRIBE_PAGE_SOURCE } from "@/config/email";
import { limitInvalidToken } from "@/server/email/unsubscribe-limit";
import { getEmailPreferenceByToken } from "@/server/services/email-preference";

export const metadata: Metadata = { title: "Email settings", robots: { index: false, follow: false } };

const SETTINGS_LINK = <Link href="/settings/profile">profile settings</Link>;

/**
 * Opened from an email, without signing in. Only reads: opening it (or a mail scanner
 * fetching it) changes nothing. The button is a plain form POST to /api/unsubscribe, so it
 * works without JavaScript, and this page then shows the stored state.
 */
export default async function UnsubscribePage({ searchParams }: PageProps<"/unsubscribe">) {
  const { token } = await searchParams;
  if (typeof token === "string") {
    const limited = await limitInvalidToken(token, await headers());
    // A page cannot set the status 429; POST /api/unsubscribe does.
    if (!limited.ok) return <Message title="Too many links that do not work"><p>{limited.error.message}</p></Message>;
  }
  const preference = typeof token === "string" ? await getEmailPreferenceByToken(token) : null;

  if (!preference || typeof token !== "string") {
    return (
      <Message title="This link does not work">
        <p>It may be incomplete. Copy the whole link from the email, or change the setting in your {SETTINGS_LINK}.</p>
      </Message>
    );
  }
  if (!preference.emailNotifications) {
    return (
      <Message title="Emails are off">
        <p>ShipWeekend will not email you. Notifications in the app stay on.</p>
        <p>To get emails again, sign in and change it in your {SETTINGS_LINK}.</p>
      </Message>
    );
  }
  return (
    <Message title="Turn off emails?">
      <p>You will get no more emails about join requests. Notifications in the app stay on.</p>
      <form method="post" action={`/api/unsubscribe?token=${encodeURIComponent(token)}`}>
        <input type="hidden" name="source" value={UNSUBSCRIBE_PAGE_SOURCE} />
        <Button type="submit">Turn off emails</Button>
      </form>
    </Message>
  );
}

function Message({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card className="mx-auto max-w-xl space-y-4">
      <h1 className="text-2xl">{title}</h1>
      {children}
    </Card>
  );
}
