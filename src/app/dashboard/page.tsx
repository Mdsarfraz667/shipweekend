import type { Metadata } from "next";
import { IdeasSection } from "@/components/dashboard/ideas-section";
import { OwnRequestsSection } from "@/components/dashboard/own-requests-section";
import { PendingRequestsSection } from "@/components/dashboard/pending-requests-section";
import { TeamsSection } from "@/components/dashboard/teams-section";
import { requireUser } from "@/server/auth/session";
import { getDeps } from "@/server/deps";
import { getDashboard } from "@/server/queries/dashboard";

export const metadata: Metadata = { title: "My weekend" };

/**
 * /dashboard (docs/FEATURES.md F-14): what needs the signed-in user now, across all
 * their ideas and teams. Private like /settings/profile: the proxy redirects visitors
 * without a session cookie, and requireUser() is the real check. The user id comes
 * from the session only.
 */
export default async function DashboardPage() {
  const user = await requireUser("/dashboard");
  const dashboard = await getDashboard(user.id, getDeps());

  return (
    <div className="space-y-10">
      <header className="space-y-2">
        <p className="font-mono text-sm font-semibold uppercase tracking-widest text-accent-ink">Dashboard</p>
        <h1 className="text-2xl sm:text-3xl">My weekend</h1>
        <p className="text-ink-muted">What is waiting for you across your ideas and teams.</p>
      </header>

      <PendingRequestsSection requests={dashboard.pendingRequests} />

      <div className="grid gap-10 lg:grid-cols-2">
        <IdeasSection ideas={dashboard.ideas} />
        <TeamsSection teams={dashboard.teams} />
      </div>

      <OwnRequestsSection requests={dashboard.ownRequests} />
    </div>
  );
}
