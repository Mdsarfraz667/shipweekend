import type { Metadata } from "next";
import { Card } from "@/components/ui";
import { requireUser } from "@/server/auth/session";

export const metadata: Metadata = { title: "Profile settings" };

/** Placeholder: the profile feature (2) replaces this content. */
export default async function ProfileSettingsPage() {
  const user = await requireUser("/settings/profile");
  return (
    <div className="space-y-6">
      <h1 className="text-2xl">Profile settings</h1>
      <Card>
        <p>
          Signed in as <strong>{user.username ?? user.name}</strong>.
        </p>
        <p className="mt-2 text-ink-muted">Profile settings coming soon.</p>
      </Card>
    </div>
  );
}
