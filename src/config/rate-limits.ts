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
  // Per address. 300: everybody at a venue of 200 to 300 people can start within the same ten
  // minutes behind one address. Still only one GitHub sign-in every two seconds.
  signInStart: { name: "sign-in-start", limit: 300, windowSeconds: 10 * MINUTE, onError: "allow", message: SIGN_IN_MESSAGE },
  /** Separate from the start: each callback makes our server call GitHub. */
  signInCallback: { name: "sign-in-callback", limit: 300, windowSeconds: 10 * MINUTE, onError: "allow", message: SIGN_IN_MESSAGE },
  /** Development and Playwright only (hundreds of sign-ins from one address). Never used in production. */
  testSignIn: { name: "test-sign-in", limit: 3000, windowSeconds: 10 * MINUTE, onError: "allow", message: SIGN_IN_MESSAGE },
  /** Per address, high: GitHub does not send a refused delivery again by itself. */
  webhook: { name: "webhook", limit: 300, windowSeconds: MINUTE, onError: "allow", message: "Too many requests." },

  // Live team page, counted in memory (createMemoryRateLimiter), so that a poll costs no
  // database write. A page that polls asks 6 times a minute; one that streams opens 1.2.
  livePollUser: { name: "live-poll-user", limit: 60, windowSeconds: MINUTE, onError: "allow", message: "Too many requests." },
  livePollAddress: { name: "live-poll-address", limit: 300, windowSeconds: MINUTE, onError: "allow", message: "Too many requests." },
  liveStreamUser: { name: "live-stream-user", limit: 30, windowSeconds: MINUTE, onError: "allow", message: "Too many requests." },
  liveStreamAddress: {
    name: "live-stream-address",
    limit: 150,
    windowSeconds: MINUTE,
    onError: "allow",
    message: "Too many requests.",
  },

  /** Links with a wrong token only, counted in memory: a valid link always works (D-033). */
  unsubscribeInvalid: {
    name: "unsubscribe-invalid",
    limit: 60,
    windowSeconds: 10 * MINUTE,
    onError: "allow",
    message: "Too many unsubscribe links that do not work.",
  },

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
  /** Checks nobody asked for with the button: /ideas/new, posting and joining with an old result. */
  gateCheck: {
    name: "gate-check",
    limit: 10,
    windowSeconds: HOUR,
    onError: "refuse",
    message: "We have checked your GitHub account many times.",
  },
  postUpdate: {
    name: "post-update",
    limit: 30,
    windowSeconds: HOUR,
    onError: "refuse",
    message: "You have posted a lot of updates in a short time.",
  },
  /** Higher than updates: a team may type in its whole plan at once. */
  addTask: {
    name: "add-task",
    limit: 60,
    windowSeconds: HOUR,
    onError: "refuse",
    message: "You have added a lot of tasks in a short time.",
  },
  /** Nobody needs it often: it is pasted into GitHub once. */
  webhookSecret: {
    name: "webhook-secret",
    limit: 20,
    windowSeconds: HOUR,
    onError: "refuse",
    message: "You have shown the webhook secret many times.",
  },
} as const satisfies Record<string, RateLimitRule>;

/** Ended windows deleted each time a new window starts. More than one, so the table shrinks. */
export const RATE_LIMIT_CLEANUP_BATCH = 20;

/** Most keys one in-memory map holds; past it the oldest are forgotten, so memory stays bounded. */
export const RATE_LIMIT_MEMORY_MAX_KEYS = 10_000;

/** One log line per rule (refusing, or failing) in this time. */
export const RATE_LIMIT_LOG_INTERVAL_MS = 60_000;
