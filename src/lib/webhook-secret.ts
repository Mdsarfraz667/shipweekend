import { hkdfSync } from "node:crypto";
import { isPlausibleId } from "@/lib/record-id";

/*
 * The webhook secret of one team (docs/DECISIONS.md D-034), derived from
 * GITHUB_WEBHOOK_SECRET and never stored. A team's secret says nothing about the app secret
 * or about another team's. Pure (no server-only import): the Playwright spec signs with it.
 */

/** Keeps these keys apart from every other derived key. Changing it breaks every installed webhook. */
const KEY_PURPOSE = "shipweekend/webhook/team/v1";
const KEY_BYTES = 32;

/**
 * 64 hex digits, always the same for one app secret and team. The id comes last, after a fixed
 * prefix, so two ids can never give the same HKDF info. Throws for an id no team can have.
 */
export function deriveTeamWebhookSecret(appSecret: string, teamId: string): string {
  if (!isPlausibleId(teamId)) throw new RangeError("Not a team id.");
  return Buffer.from(hkdfSync("sha256", appSecret, "", `${KEY_PURPOSE}:${teamId}`, KEY_BYTES)).toString("hex");
}
