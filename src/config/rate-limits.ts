/** Rate limits per user or per client address (docs/DECISIONS.md D-030). */

export type RateLimitRule = {
  /** Prefix of the stored key. Renaming a rule resets its counters. */
  name: string;
  /** Calls allowed per window. */
  limit: number;
  /** The window starts with the first call and ends this many seconds later. */
  windowSeconds: number;
  /** What to do when the limiter itself fails (database error): let the call through, or refuse it. */
  onError: "allow" | "refuse";
  /** First sentence shown when refused; "Please try again in …" is added to it. */
  message: string;
};

const MINUTE = 60;
const HOUR = 60 * MINUTE;

const SIGN_IN_MESSAGE = "Too many sign-in attempts from your network.";

export const RATE_LIMITS = {
  // Per address. Many people can share one address (an event's Wi-Fi), so not too tight.
  signInStart: { name: "sign-in-start", limit: 60, windowSeconds: 10 * MINUTE, onError: "allow", message: SIGN_IN_MESSAGE },
  /** Separate from the start: each callback makes our server call GitHub. */
  signInCallback: { name: "sign-in-callback", limit: 60, windowSeconds: 10 * MINUTE, onError: "allow", message: SIGN_IN_MESSAGE },
  /** Development and Playwright only (hundreds of sign-ins from one address). Never used in production. */
  testSignIn: { name: "test-sign-in", limit: 3000, windowSeconds: 10 * MINUTE, onError: "allow", message: SIGN_IN_MESSAGE },
  /** Per address, high: GitHub does not send a refused delivery again by itself. */
  webhook: { name: "webhook", limit: 300, windowSeconds: MINUTE, onError: "allow", message: "Too many requests." },

  // Per signed-in user.
  postIdea: {
    name: "post-idea",
    limit: 10,
    windowSeconds: HOUR,
    onError: "refuse",
    message: "You have posted a lot of ideas in a short time.",
  },
  joinRequest: {
    name: "join-request",
    limit: 20,
    windowSeconds: HOUR,
    onError: "refuse",
    message: "You have sent a lot of join requests in a short time.",
  },
  /** On top of the 60-second cooldown (GATE_THRESHOLDS.recheckCooldownSeconds). */
  gateRecheck: {
    name: "gate-recheck",
    limit: 10,
    windowSeconds: HOUR,
    onError: "refuse",
    message: "You have re-checked your GitHub account many times.",
  },
} as const satisfies Record<string, RateLimitRule>;

/** Ended windows deleted each time a new window starts. More than one, so the table shrinks. */
export const RATE_LIMIT_CLEANUP_BATCH = 20;
