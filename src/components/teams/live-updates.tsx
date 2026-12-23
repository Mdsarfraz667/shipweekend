"use client";

import { useRouter } from "next/navigation";
import { startTransition, useEffect, useState } from "react";
import { LIVE_CLIENT_TIMING, LIVE_UPDATED_NOTICE_MS, teamLivePath, teamLiveVersionPath } from "@/config/live";
import {
  browserLivePoll,
  browserLiveSource,
  connectTeamLive,
  type LiveState,
  type PageVisibility,
} from "@/lib/team-live-client";

const STATE_LABEL: Record<LiveState, string> = {
  connecting: "Connecting…",
  live: "Live",
  reconnecting: "Reconnecting…",
  polling: `Checking for updates every ${LIVE_CLIENT_TIMING.pollIntervalMs / 1000} seconds`,
  paused: "Paused while this tab is hidden",
};

const UPDATED_TEXT = "Updated just now";

const documentVisibility: PageVisibility = {
  isHidden: () => document.visibilityState === "hidden",
  subscribe(callback) {
    document.addEventListener("visibilitychange", callback);
    return () => document.removeEventListener("visibilitychange", callback);
  },
};

/**
 * F-17: keeps the team page up to date. Opens the live stream and calls router.refresh()
 * when the team's version changes, so the server renders the page again with all its
 * normal rules. When a stream cannot stay open it polls instead (D-029). The refresh
 * keeps client state: focus, scroll and typed form text stay.
 * Renders nothing until JavaScript runs, so the page without JavaScript is unchanged.
 * The page does not render this at all once the weekend is over.
 */
export function LiveUpdates({ teamId }: { teamId: string }) {
  const router = useRouter();
  const [state, setState] = useState<LiveState | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);

  useEffect(() => {
    const connection = connectTeamLive({
      url: teamLivePath(teamId),
      pollUrl: teamLiveVersionPath(teamId),
      createSource: browserLiveSource,
      poll: browserLivePoll,
      visibility: documentVisibility,
      onState: setState,
      onChange: () => {
        startTransition(() => router.refresh());
        setUpdatedAt(Date.now());
      },
      timing: LIVE_CLIENT_TIMING,
      random: Math.random,
    });
    return connection.stop;
  }, [teamId, router]);

  useEffect(() => {
    if (updatedAt === null) return;
    const timer = setTimeout(() => setUpdatedAt(null), LIVE_UPDATED_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [updatedAt]);

  return (
    <div className="flex min-h-6 flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-muted">
      {state ? (
        <p className="inline-flex items-center gap-2" data-testid="live-indicator" data-state={state}>
          <span
            aria-hidden="true"
            className={`inline-block h-2 w-2 shrink-0 rounded-full ${state === "live" ? "bg-success" : "bg-line-strong"}`}
          />
          <span>
            <span className="sr-only">Live updates: </span>
            {STATE_LABEL[state]}
          </span>
        </p>
      ) : null}
      <p role="status" aria-live="polite" aria-atomic="true" data-testid="live-updated">
        {updatedAt !== null ? UPDATED_TEXT : ""}
      </p>
    </div>
  );
}
