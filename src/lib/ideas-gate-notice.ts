/**
 * Copy for the notice shown on /ideas/new when the GitHub experience gate refuses a post.
 * Pure so the two cases can be unit-tested without rendering.
 *
 * - GATE_FAILED: the stored numbers do not meet the thresholds. Point to the profile
 *   settings page, which shows each number and what is missing.
 * - anything else (GATE_ERROR, or an unexpected code): GitHub could not be checked.
 *   That is neither a pass nor a fail, so say so and offer to try again. Reloading
 *   /ideas/new runs the check again.
 */
import { GATE_PANEL_HREF } from "@/config/gate";

export type GateNoticeKind = "failed" | "error";

export type GateNoticeContent = {
  kind: GateNoticeKind;
  title: string;
  explanation: string;
  action: { label: string; href: string };
};

export const GATE_FAILED_CONTENT: GateNoticeContent = {
  kind: "failed",
  title: "Posting needs a more experienced GitHub account",
  explanation:
    "To keep teams reliable, ideas can only be posted by developers whose GitHub account meets the experience requirements (account age, merged pull requests and recent contributions). Your profile settings show your numbers and what is missing.",
  action: { label: "Go to profile settings", href: GATE_PANEL_HREF },
};

export const GATE_ERROR_CONTENT: GateNoticeContent = {
  kind: "error",
  title: "We could not check your GitHub account right now",
  explanation:
    "This is not a pass or a fail and does not count against you. GitHub did not answer in time or refused the request. Try again in a moment.",
  action: { label: "Try again", href: "/ideas/new" },
};

export function gateNoticeContent(code: string): GateNoticeContent {
  return code === "GATE_FAILED" ? GATE_FAILED_CONTENT : GATE_ERROR_CONTENT;
}
