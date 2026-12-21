import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GatePanel } from "@/components/gate";
import { isTestLoginEnabled } from "@/config/env";
import { requireUser } from "@/server/auth/session";

export const metadata: Metadata = { title: "Gate preview", robots: { index: false } };

/**
 * Development-only page to see <GatePanel /> before it is mounted on
 * /settings/profile. Does not exist unless test sign-in is enabled (never in production).
 */
export default async function GatePreviewPage() {
  if (!isTestLoginEnabled()) notFound();
  await requireUser("/dev/gate-preview");
  return (
    <div className="space-y-6">
      <h1 className="text-2xl">Gate preview</h1>
      <GatePanel />
    </div>
  );
}
