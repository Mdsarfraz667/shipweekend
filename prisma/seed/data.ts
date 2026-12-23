/**
 * What the seed creates, as plain data computed from "now". No database access here.
 * Every username starts with `seed-` and every fixed id with `seed_`, so the seed can
 * find and replace exactly its own rows.
 */
import type { Availability, ExperienceLevel, GateStatus, IdeaStatus, TeamStatus } from "@/generated/prisma/enums";
import { addUtcDays, nextSaturday, weekendEnd } from "@/lib/dates";

export const SEED_USERNAME_PREFIX = "seed-";
export const SEED_ID_PREFIX = "seed_";

const HOUR_MS = 60 * 60 * 1000;

export type SeedUser = {
  key: string;
  name: string;
  gate: Exclude<GateStatus, "ERROR">;
  /** Stored GitHub numbers for PASSED / FAILED users (null for UNCHECKED). */
  numbers: { accountAgeDays: number; mergedPrs: number; contributions: number } | null;
  bio: string;
  skills: string[];
  level: ExperienceLevel;
  timezone: string;
  availability: Availability;
};

const PASSING = { accountAgeDays: 3 * 365, mergedPrs: 42, contributions: 900 };

function passing(
  key: string,
  name: string,
  skills: string[],
  level: ExperienceLevel,
  timezone: string,
  availability: Availability,
  bio: string,
): SeedUser {
  return { key, name, gate: "PASSED", numbers: PASSING, bio, skills, level, timezone, availability };
}

export const SEED_USERS: readonly SeedUser[] = [
  passing("ana", "Ana (seed)", ["typescript", "react", "nextjs"], "ADVANCED", "Europe/Berlin", "FULL_WEEKEND", "Frontend developer who likes small, finished things."),
  passing("ben", "Ben (seed)", ["go", "postgres", "docker"], "EXPERT", "America/New_York", "FULL_WEEKEND", "Backend and databases. Will write the migrations."),
  passing("cara", "Cara (seed)", ["ui-design", "ux-research", "react"], "INTERMEDIATE", "Europe/Lisbon", "SATURDAY_ONLY", "Designer who codes a little."),
  passing("dan", "Dan (seed)", ["python", "django", "postgres"], "ADVANCED", "Asia/Kolkata", "FLEXIBLE", "Python web developer."),
  passing("eve", "Eve (seed)", ["typescript", "nodejs", "graphql"], "EXPERT", "UTC", "FULL_WEEKEND", "Full-stack. Usually the one who sets up CI."),
  passing("finn", "Finn (seed)", ["react-native", "typescript", "ios"], "INTERMEDIATE", "Australia/Sydney", "SUNDAY_ONLY", "Mobile developer."),
  passing("gia", "Gia (seed)", ["rust", "go", "security"], "ADVANCED", "Europe/Rome", "FULL_WEEKEND", "Systems and security."),
  passing("kai", "Kai (seed)", ["testing", "javascript", "devops"], "BEGINNER", "America/Los_Angeles", "FLEXIBLE", "Learning by shipping."),
  {
    key: "hugo", name: "Hugo (seed, fails the gate)", gate: "FAILED",
    numbers: { accountAgeDays: 200, mergedPrs: 5, contributions: 40 },
    bio: "New to GitHub: fails all three checks.", skills: ["javascript", "react"],
    level: "BEGINNER", timezone: "Europe/London", availability: "FULL_WEEKEND",
  },
  {
    key: "ivy", name: "Ivy (seed, near miss)", gate: "FAILED",
    numbers: { accountAgeDays: 400, mergedPrs: 12, contributions: 260 },
    bio: "Old enough and active enough, but only 12 merged pull requests.", skills: ["python", "machine-learning"],
    level: "INTERMEDIATE", timezone: "America/Toronto", availability: "SATURDAY_ONLY",
  },
  {
    key: "jo", name: "Jo (seed, not checked yet)", gate: "UNCHECKED", numbers: null,
    bio: "Gate not checked yet: the first gated action checks it.", skills: ["kotlin", "android"],
    level: "INTERMEDIATE", timezone: "Africa/Lagos", availability: "FLEXIBLE",
  },
];

export const seedUserId = (key: string): string => `${SEED_ID_PREFIX}user_${key}`;
export const seedUsername = (key: string): string => `${SEED_USERNAME_PREFIX}${key}`;

export type SeedRole = { name: string; memberKey?: string };

export type SeedRepoEvent = {
  type: "PING" | "PUSH" | "PULL_REQUEST_OPENED" | "PULL_REQUEST_MERGED" | "PULL_REQUEST_CLOSED";
  actorLogin: string;
  hoursAgo: number;
  branch?: string;
  commitCount?: number;
  commitMessage?: string;
  prNumber?: number;
  prTitle?: string;
  url?: string;
};

export type SeedTeam = {
  key: string;
  stage: string;
  ownerKey: string;
  title: string;
  problem: string;
  stack: string[];
  weekendDate: Date;
  createdAt: Date;
  ideaStatus: IdeaStatus;
  teamStatus: TeamStatus;
  goal?: string;
  repoUrl?: string;
  chatUrl?: string;
  startedAt?: Date;
  shippedAt?: Date;
  roles: SeedRole[];
  /** Pending join requests: user → role index. */
  pending?: Array<{ userKey: string; roleIndex: number; message: string }>;
  tasks?: Array<{ title: string; assigneeKey?: string; done: boolean }>;
  updates?: Array<{ authorKey: string; body: string; hoursAgo: number }>;
  demo?: { liveUrl: string; repoUrl: string; description: string; submittedByKey: string };
  /** F-16 repo activity, as if delivered by the GitHub webhook `hoursAgo` hours before now. */
  repoEvents?: SeedRepoEvent[];
  /** Participation answers: confirmer → subject → took part. Only for ended weekends. */
  confirmations?: Array<[confirmer: string, subject: string, tookPart: boolean]>;
};

/** The upcoming Saturday (always after today) and the two most recent weekends that have ended. */
export function seedWeekends(now: Date) {
  const upcoming = nextSaturday(now);
  let lastEnded = addUtcDays(upcoming, -7);
  if (weekendEnd(lastEnded).getTime() > now.getTime()) lastEnded = addUtcDays(lastEnded, -7);
  return { upcoming, later: addUtcDays(upcoming, 7), muchLater: addUtcDays(upcoming, 14), lastEnded, earlier: addUtcDays(lastEnded, -7) };
}

const at = (day: Date, hourUtc: number): Date => new Date(day.getTime() + hourUtc * HOUR_MS);

function allConfirm(members: string[], overrides: Record<string, boolean> = {}): Array<[string, string, boolean]> {
  return members.flatMap((confirmer) =>
    members.filter((subject) => subject !== confirmer).map((subject): [string, string, boolean] => [
      confirmer, subject, overrides[`${confirmer}>${subject}`] ?? true,
    ]),
  );
}

export function seedTeams(now: Date): SeedTeam[] {
  const w = seedWeekends(now);
  const recent = addUtcDays(now, -2);
  return [
    {
      key: "open", stage: "OPEN, all roles open, 3 pending requests", ownerKey: "ana",
      title: "Issue triage bot for small repos", problem: "Maintainers of small open-source repos lose new issues in the noise. A bot could label and route them.",
      stack: ["typescript", "nodejs", "github api"], weekendDate: w.upcoming, createdAt: recent, ideaStatus: "OPEN", teamStatus: "FORMING",
      roles: [{ name: "Frontend" }, { name: "Backend" }, { name: "Designer" }],
      pending: [
        { userKey: "ben", roleIndex: 1, message: "I can do the webhook side in Go or Node." },
        { userKey: "cara", roleIndex: 2, message: "Happy to design the settings page." },
        { userKey: "dan", roleIndex: 1, message: "Backend is my thing." },
      ],
    },
    {
      key: "partial", stage: "OPEN, one of three roles filled, 1 pending request", ownerKey: "ben",
      title: "Shared weekend budget tracker", problem: "Friends on a trip split costs in a chat thread and nobody knows who owes what at the end.",
      stack: ["go", "postgres", "react"], weekendDate: w.later, createdAt: recent, ideaStatus: "OPEN", teamStatus: "FORMING",
      roles: [{ name: "Frontend", memberKey: "eve" }, { name: "Backend" }, { name: "Mobile" }],
      pending: [{ userKey: "finn", roleIndex: 2, message: "I can build the React Native client." }],
    },
    {
      key: "closed", stage: "CLOSED by the owner", ownerKey: "cara",
      title: "Recipe scaler with unit conversion", problem: "Scaling a recipe from 4 to 7 people means doing fraction arithmetic in your head while cooking.",
      stack: ["react", "typescript"], weekendDate: w.muchLater, createdAt: recent, ideaStatus: "CLOSED", teamStatus: "FORMING",
      roles: [{ name: "Developer" }],
    },
    {
      key: "forming", stage: "FORMING with a goal, ready to start", ownerKey: "dan",
      title: "Colour palette contrast checker", problem: "Designers pick palettes that fail WCAG contrast and only find out at review time.",
      stack: ["python", "django"], weekendDate: w.later, createdAt: recent, ideaStatus: "OPEN", teamStatus: "FORMING",
      goal: "paste a palette and see which colour pairs fail WCAG AA, with a suggested fix",
      roles: [{ name: "Frontend", memberKey: "gia" }, { name: "Backend" }],
    },
    {
      key: "missed", stage: "MISSED: last weekend passed before the team started, 1 member, 1 pending request", ownerKey: "kai",
      title: "Flaky test finder", problem: "Teams rerun the same failing test five times and never write down which ones are flaky.",
      stack: ["javascript", "testing"], weekendDate: w.lastEnded, createdAt: addUtcDays(w.lastEnded, -5), ideaStatus: "OPEN", teamStatus: "FORMING",
      goal: "upload test reports and see which tests fail at random",
      roles: [{ name: "Backend", memberKey: "dan" }, { name: "Frontend" }],
      pending: [{ userKey: "eve", roleIndex: 1, message: "I would like to build the report page." }],
    },
    {
      key: "started", stage: "STARTED, FULL (4 members), tasks and updates", ownerKey: "eve",
      title: "Pull request review reminders", problem: "Pull requests wait days for review because nobody notices them in the notification flood.",
      stack: ["typescript", "nodejs", "postgres"], weekendDate: w.upcoming, createdAt: addUtcDays(now, -5), ideaStatus: "OPEN", teamStatus: "STARTED",
      goal: "connect a repo and get one daily message listing pull requests waiting for their review",
      repoUrl: "https://github.com/example/seed-review-reminders", chatUrl: "https://chat.example.com/seed-review-reminders",
      startedAt: new Date(now.getTime() - 3 * HOUR_MS),
      roles: [{ name: "Frontend", memberKey: "finn" }, { name: "Backend", memberKey: "gia" }, { name: "QA", memberKey: "kai" }],
      tasks: [
        { title: "Set up the repo and CI", assigneeKey: "eve", done: true },
        { title: "GitHub API client for open pull requests", assigneeKey: "gia", done: false },
        { title: "Settings page", assigneeKey: "finn", done: false },
        { title: "Test plan for the daily digest", assigneeKey: "kai", done: false },
        { title: "Write the README", done: false },
      ],
      updates: [
        { authorKey: "eve", body: "Repo and CI are up. Everyone has push access.", hoursAgo: 2.5 },
        { authorKey: "gia", body: "Pull request query works against the sandbox org.", hoursAgo: 1 },
      ],
      repoEvents: [
        { type: "PING", actorLogin: "seed-eve", hoursAgo: 2.9 },
        {
          type: "PUSH", actorLogin: "seed-eve", hoursAgo: 2.6, branch: "main", commitCount: 3, commitMessage: "Set up Next.js, CI and the database",
          url: "https://github.com/example/seed-review-reminders/compare/1a2b3c4d5e6f...7a8b9c0d1e2f",
        },
        {
          type: "PULL_REQUEST_OPENED", actorLogin: "seed-gia", hoursAgo: 1.2, prNumber: 2, prTitle: "GitHub API client for open pull requests",
          url: "https://github.com/example/seed-review-reminders/pull/2",
        },
        {
          type: "PULL_REQUEST_MERGED", actorLogin: "seed-eve", hoursAgo: 0.5, prNumber: 2, prTitle: "GitHub API client for open pull requests",
          url: "https://github.com/example/seed-review-reminders/pull/2",
        },
      ],
    },
    {
      key: "shipped", stage: "SHIPPED last weekend with a demo, FULL, everyone confirmed", ownerKey: "finn",
      title: "Pocket standup timer", problem: "Remote standups run long because nobody keeps time and the same person always talks first.",
      stack: ["react-native", "typescript"], weekendDate: w.lastEnded, createdAt: addUtcDays(w.lastEnded, -6), ideaStatus: "OPEN", teamStatus: "SHIPPED",
      goal: "start a standup, get a random speaking order and a timer per person",
      repoUrl: "https://github.com/example/seed-standup-timer",
      startedAt: at(w.lastEnded, 9), shippedAt: at(addUtcDays(w.lastEnded, 1), 16),
      roles: [{ name: "Frontend", memberKey: "ana" }, { name: "Backend", memberKey: "ben" }, { name: "Designer", memberKey: "cara" }],
      demo: {
        liveUrl: "https://seed-standup-timer.example.com", repoUrl: "https://github.com/example/seed-standup-timer",
        description: "A phone app that picks a random speaking order for your standup and keeps a timer for each person.",
        submittedByKey: "finn",
      },
      confirmations: allConfirm(["finn", "ana", "ben", "cara"]),
    },
    {
      key: "past", stage: "STARTED two weekends ago, never shipped, mixed confirmations", ownerKey: "gia",
      title: "Dependency licence report", problem: "Small teams do not know which licences their dependencies use until a customer asks.",
      stack: ["rust", "go"], weekendDate: w.earlier, createdAt: addUtcDays(w.earlier, -6), ideaStatus: "OPEN", teamStatus: "STARTED",
      goal: "upload a lockfile and get a table of licences",
      startedAt: at(w.earlier, 9),
      roles: [{ name: "Backend", memberKey: "kai" }, { name: "Frontend", memberKey: "ana" }],
      confirmations: allConfirm(["gia", "kai", "ana"], { "gia>kai": false, "ana>kai": false }),
    },
  ];
}
