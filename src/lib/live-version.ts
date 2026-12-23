import { createHash } from "node:crypto";
import { LIVE_VERSION_EVENT } from "@/config/live";

/**
 * What the live stream watches for one team (F-17). Counts and newest timestamps, plus
 * the team's own fields. The chat link is not in here: a change to it shows up through
 * `teamUpdatedAt`, so its text never enters the hash input.
 */
export type TeamLiveSnapshot = {
  status: string;
  goal: string | null;
  repoUrl: string | null;
  teamUpdatedAt: Date;
  startedAt: Date | null;
  shippedAt: Date | null;
  memberCount: number;
  members: { count: number; newest: Date | null };
  /** `fingerprint` changes when any task is ticked, unticked or (re)assigned. */
  tasks: { count: number; done: number; newest: Date | null; fingerprint: string };
  updates: { count: number; newest: Date | null };
  repoEvents: { count: number; newest: Date | null };
  demoUpdatedAt: Date | null;
};

/** Length of the version string sent to the browser (hex characters). */
const VERSION_LENGTH = 32;

const time = (value: Date | null): string | null => (value ? value.toISOString() : null);

/** A fixed-order list of every field, so the hash does not depend on key order. */
function snapshotParts(s: Readonly<TeamLiveSnapshot>): ReadonlyArray<string | number | null> {
  return [
    s.status,
    s.goal,
    s.repoUrl,
    time(s.teamUpdatedAt),
    time(s.startedAt),
    time(s.shippedAt),
    s.memberCount,
    s.members.count,
    time(s.members.newest),
    s.tasks.count,
    s.tasks.done,
    time(s.tasks.newest),
    s.tasks.fingerprint,
    s.updates.count,
    time(s.updates.newest),
    s.repoEvents.count,
    time(s.repoEvents.newest),
    time(s.demoUpdatedAt),
  ];
}

/** Opaque version of a team snapshot: equal snapshots give equal strings. Pure. */
export function teamLiveVersion(snapshot: Readonly<TeamLiveSnapshot>): string {
  return createHash("sha256").update(JSON.stringify(snapshotParts(snapshot))).digest("hex").slice(0, VERSION_LENGTH);
}

const SAFE_SSE_VALUE = /^[^\r\n]*$/;

function assertSingleLine(value: string): string {
  if (!SAFE_SSE_VALUE.test(value)) throw new Error("SSE value must be a single line.");
  return value;
}

/** `event: version` with the version as its only data. */
export function sseVersionEvent(version: string): string {
  return `event: ${LIVE_VERSION_EVENT}\ndata: ${assertSingleLine(version)}\n\n`;
}

/** A comment line: ignored by EventSource, keeps the connection open. */
export function sseComment(text: string): string {
  return `: ${assertSingleLine(text)}\n\n`;
}

/** Tells the browser how long to wait before reconnecting. */
export function sseRetry(ms: number): string {
  return `retry: ${Math.max(0, Math.round(ms))}\n\n`;
}
