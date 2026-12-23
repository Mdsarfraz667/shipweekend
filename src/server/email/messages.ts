import type { EmailMessage } from "@/server/email/sender";

/*
 * Pure builders for the three join-request emails (docs/DECISIONS.md D-033). Plain text only.
 * User-written text (the idea title) and usernames go through singleLine(), so they cannot
 * add a header or a line of their own. The requester's message is left out on purpose: it is
 * free text from a stranger, and the owner reads it on the idea page.
 */

export type RequestEmailType = "JOIN_REQUEST_RECEIVED" | "JOIN_REQUEST_ACCEPTED" | "JOIN_REQUEST_DECLINED";

export type RequestEmailInput = {
  type: RequestEmailType;
  to: string;
  ideaTitle: string;
  /** GitHub login, not the free-text display name. Null when that account is gone. */
  actorUsername: string | null;
  ideaId: string;
  teamId: string | null;
  /** Public origin of the app, from AUTH_URL (never from a request header). */
  origin: string;
  unsubscribePageUrl: string;
  unsubscribePostUrl: string;
};

const MAX_TITLE_LENGTH = 100;
const MAX_USERNAME_LENGTH = 39;
const MAX_ADDRESS_LENGTH = 254;

/** Control characters (CR, LF, NUL, …), line and paragraph separators, and text-direction overrides. */
const UNSAFE_CHARACTERS = /[\p{Cc}\u2028\u2029\u200E\u200F\u202A-\u202E\u2066-\u2069]+/gu;

/** One clean line of at most `maxLength` characters. */
export function singleLine(value: string, maxLength: number): string {
  const characters = [...value.replace(UNSAFE_CHARACTERS, " ").replace(/\s+/g, " ").trim()];
  return characters.length <= maxLength ? characters.join("") : `${characters.slice(0, maxLength - 1).join("")}…`;
}

/** One bare address: no spaces, line breaks, lists or display names. Anything else is skipped, not repaired. */
export function isUsableAddress(address: string): boolean {
  return address.length <= MAX_ADDRESS_LENGTH && /^[^\s\p{Cc}@<>,;:"()]+@[^\s\p{Cc}@<>,;:"()]+$/u.test(address);
}

type Content = { subject: string; lines: string[] };

function content(input: RequestEmailInput): Content {
  const title = `"${singleLine(input.ideaTitle, MAX_TITLE_LENGTH)}"`;
  const actor = input.actorUsername ? singleLine(input.actorUsername, MAX_USERNAME_LENGTH) : "Someone";
  const ideaUrl = `${input.origin}/ideas/${encodeURIComponent(input.ideaId)}`;
  switch (input.type) {
    case "JOIN_REQUEST_RECEIVED":
      return {
        subject: `${actor} asked to join ${title}`,
        lines: [`${actor} asked to join your idea ${title}.`, "", "Read the request and accept or decline it:", ideaUrl],
      };
    case "JOIN_REQUEST_ACCEPTED": {
      const url = input.teamId ? `${input.origin}/teams/${encodeURIComponent(input.teamId)}` : ideaUrl;
      return {
        subject: `You are on the team for ${title}`,
        lines: [`${actor} accepted your request to join ${title}.`, "", "Open the team page:", url],
      };
    }
    case "JOIN_REQUEST_DECLINED":
      // One wording for every decline: the owner's own, and the automatic ones.
      return {
        subject: `Your request to join ${title} was declined`,
        lines: [
          `Your request to join ${title} by ${actor} was declined.`,
          "This also happens when the role is filled, the idea is closed or the team has started.",
          "",
          "See the idea:",
          ideaUrl,
        ],
      };
  }
}

export function buildRequestEmail(input: RequestEmailInput): EmailMessage {
  const { subject, lines } = content(input);
  return {
    to: input.to,
    subject,
    text: [
      ...lines,
      "",
      "--",
      "ShipWeekend sends you this because of a join request.",
      "Turn off all emails (no sign-in needed):",
      input.unsubscribePageUrl,
      "",
    ].join("\n"),
    headers: {
      "List-Unsubscribe": `<${input.unsubscribePostUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}
