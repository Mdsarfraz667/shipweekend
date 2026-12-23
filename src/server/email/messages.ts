import type { EmailMessage } from "@/server/email/sender";

/*
 * Pure builders for the three join-request emails (docs/DECISIONS.md D-033). Plain text only.
 * User-written text (the idea title) and usernames go through singleLine(), so they cannot
 * add a header or a line of their own. A title that holds anything like a link is replaced by
 * neutral words: the owner can edit it while requests are pending, and mail clients turn even
 * plain text into links. The requester's message is always left out: it is free text from a
 * stranger, and the owner reads it on the idea page.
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

/** Control characters (CR, LF, NUL, …) and line or paragraph separators: each run becomes a space. */
const LINE_BREAKING = /[\p{Cc}\u2028\u2029]+/gu;

/**
 * Invisible characters, removed: soft hyphen, zero-width space, word joiner, byte order mark, and
 * text-direction marks. Not all of \p{Cf}: emoji and some scripts need the joiners U+200C and U+200D.
 */
const INVISIBLE = /[\u00AD\u061C\u200B\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]+/gu;

/** One clean line of at most `maxLength` characters. */
export function singleLine(value: string, maxLength: number): string {
  // Invisible first: U+FEFF counts as white space for \s.
  const characters = [...value.replace(INVISIBLE, "").replace(LINE_BREAKING, " ").replace(/\s+/g, " ").trim()];
  return characters.length <= maxLength ? characters.join("") : `${characters.slice(0, maxLength - 1).join("")}…`;
}

/** One bare address: no spaces, line breaks, lists or display names. Anything else is skipped, not repaired. */
export function isUsableAddress(address: string): boolean {
  return address.length <= MAX_ADDRESS_LENGTH && /^[^\s\p{Cc}@<>,;:"()]+@[^\s\p{Cc}@<>,;:"()]+$/u.test(address);
}

/** "scheme://", "www.", an address (text on both sides of an @), or a bare IPv4 address. */
const LINK_MARKERS = /:\/\/|\bwww\.|[^\s@]@[^\s@]|\b\d{1,3}(?:\.\d{1,3}){3}\b/iu;

/** Words joined by single dots: "evil.com", "Node.js", "v2.0.1". */
const DOTTED_WORDS = /[\p{L}\p{M}\p{N}_-]+(?:\.[\p{L}\p{M}\p{N}_-]+)+/gu;

/** What a top-level domain looks like: two or more letters, or the "xn--" form. */
const DOMAIN_ENDING = /^(?:xn--[a-z0-9-]+|[\p{L}\p{M}]{2,})$/iu;

/** Common file or library endings that are not top-level domains, so "Node.js" may be shown. */
const NOT_A_DOMAIN_ENDING = new Set(["js", "jsx", "ts", "tsx", "css", "html", "json", "yaml", "yml", "xml", "csv", "sql", "txt", "pdf"]);

/**
 * True when a mail client could turn part of `value` into a link. Errs on the side of true:
 * "Socket.io" and "ASP.NET" are real domains, so they count, and the reader loses only the title.
 */
export function looksLikeLink(value: string): boolean {
  // Compare what a reader sees: full-width letters and dots folded, every invisible character gone.
  const text = value.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/\u3002(?=[a-z])/giu, ".");
  if (LINK_MARKERS.test(text)) return true;
  return [...text.matchAll(DOTTED_WORDS)].some(([words]) =>
    words
      .split(".")
      .slice(1)
      .some((word) => DOMAIN_ENDING.test(word) && !NOT_A_DOMAIN_ENDING.has(word.toLowerCase())),
  );
}

type Content = { subject: string; lines: string[] };

function content(input: RequestEmailInput): Content {
  // Null: not fit for an email. The linked page shows the real title.
  const title = looksLikeLink(input.ideaTitle) ? null : `"${singleLine(input.ideaTitle, MAX_TITLE_LENGTH)}"`;
  const actor = input.actorUsername ? singleLine(input.actorUsername, MAX_USERNAME_LENGTH) : "Someone";
  const ideaUrl = `${input.origin}/ideas/${encodeURIComponent(input.ideaId)}`;
  switch (input.type) {
    case "JOIN_REQUEST_RECEIVED":
      return {
        subject: `${actor} asked to join ${title ?? "your idea"}`,
        lines: [`${actor} asked to join your idea${title ? ` ${title}` : ""}.`, "", "Read the request and accept or decline it:", ideaUrl],
      };
    case "JOIN_REQUEST_ACCEPTED": {
      const url = input.teamId ? `${input.origin}/teams/${encodeURIComponent(input.teamId)}` : ideaUrl;
      return {
        subject: `You are on the team for ${title ?? "an idea you asked to join"}`,
        lines: [`${actor} accepted your request to join ${title ?? "an idea"}.`, "", "Open the team page:", url],
      };
    }
    case "JOIN_REQUEST_DECLINED":
      // One wording for every decline: the owner's own, and the automatic ones.
      return {
        subject: `Your request to join ${title ?? "an idea"} was declined`,
        lines: [
          `Your request to join ${title ?? "an idea"} by ${actor} was declined.`,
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
