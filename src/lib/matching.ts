/**
 * Explainable teammate matching (docs/FEATURES.md F-12). Pure: no database, no clock.
 * Says in plain sentences why a developer fits a role; the label comes from fixed
 * rules in src/config/matching.ts, never from hidden weights.
 */
import {
  DAYTIME_END_HOUR,
  DAYTIME_START_HOUR,
  GOOD_FIT_MIN_SHARED_HOURS,
  ROLE_KEYWORD_SUBSTRING_MIN_LENGTH,
  ROLE_SKILL_EXAMPLES,
  ROLE_SKILL_GROUPS,
  SKILL_ALIASES,
  STRONG_FIT_MIN_SHARED_HOURS,
  STRONG_FIT_MIN_STACK_SHARE,
} from "@/config/matching";
import { EXPERIENCE_LEVEL_LABELS, SKILL_LABELS, isSkill, skillLabel, type Skill } from "@/config/profile";
import type { ExperienceLevel } from "@/generated/prisma/enums";

const HOUR_MS = 60 * 60 * 1000;

export type DeveloperMatchInput = {
  skills: readonly string[];
  experienceLevel: ExperienceLevel | null;
  timezone: string | null;
};

export type OwnerMatchInput = {
  experienceLevel: ExperienceLevel | null;
  timezone: string | null;
};

export type IdeaMatchInput = {
  stack: readonly string[];
  /** The idea's Saturday (stored as a UTC date at 00:00). */
  weekendDate: Date;
};

/** "viewer": the developer reads about themself. "owner": the owner reads about a requester. */
export type MatchPerspective = "viewer" | "owner";

export type FitLabel = "STRONG" | "GOOD" | "PARTIAL";

export const FIT_LABEL_TEXT: Record<FitLabel, string> = {
  STRONG: "Strong fit",
  GOOD: "Good fit",
  PARTIAL: "Partial fit",
};

const FIT_RANK: Record<FitLabel, number> = { STRONG: 3, GOOD: 2, PARTIAL: 1 };

export type StackReason = { kind: "stack"; known: string[]; missing: string[]; total: number; sentence: string };
export type RoleReason = { kind: "role"; matched: string[]; typical: string[]; sentence: string };
export type LevelReason = {
  kind: "level";
  developer: ExperienceLevel | null;
  owner: ExperienceLevel | null;
  sentence: string;
};
export type TimezoneReason = {
  kind: "timezone";
  /** Hours of shared daytime; 0 when either zone is unknown. */
  hours: number;
  known: boolean;
  sentence: string;
};
export type MatchReason = StackReason | RoleReason | LevelReason | TimezoneReason;

export type MatchResult = {
  role: string;
  label: FitLabel;
  labelText: string;
  /** e.g. "Good fit for Backend". */
  headline: string;
  reasons: MatchReason[];
};

export type MatchInput = {
  developer: DeveloperMatchInput;
  owner: OwnerMatchInput;
  idea: IdeaMatchInput;
  role: string;
  perspective?: MatchPerspective;
};

// ---------------------------------------------------------------------------
// Skills

/** Lowercase, letters and digits only ("Next.js" → "nextjs", "C#" → "csharp", "C++" → "cplusplus"). */
export function normaliseSkillText(text: string): string {
  return text.toLowerCase().replace(/#/g, "sharp").replace(/\+/g, "plus").replace(/[^a-z0-9]/g, "");
}

const SKILL_INDEX: ReadonlyMap<string, Skill> = new Map(
  (Object.entries(SKILL_LABELS) as Array<[Skill, string]>).flatMap(([id, label]) => [
    [normaliseSkillText(id), id],
    [normaliseSkillText(label), id],
  ]),
);

/** The skill id a free-text tag or skill means, or its normalised text when it is no known skill. */
export function canonicalSkill(text: string): string {
  const normalised = normaliseSkillText(text);
  return SKILL_ALIASES[normalised] ?? SKILL_INDEX.get(normalised) ?? normalised;
}

function displaySkill(tag: string): string {
  const canonical = canonicalSkill(tag);
  return isSkill(canonical) ? skillLabel(canonical) : tag.trim();
}

/** Typical skills implied by a role name, in group order; empty for an unknown role name. */
export function roleSkills(roleName: string): Skill[] {
  const words = roleName.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const joined = words.join("");
  const matches = (keyword: string) =>
    words.includes(keyword) || (keyword.length >= ROLE_KEYWORD_SUBSTRING_MIN_LENGTH && joined.includes(keyword));
  const skills = Object.values(ROLE_SKILL_GROUPS)
    .filter((group) => group.keywords.some(matches))
    .flatMap((group) => group.skills);
  return [...new Set(skills)];
}

function list(items: readonly string[]): string {
  return items.join(", ");
}

const SUBJECT: Record<MatchPerspective, { know: string; notKnow: string; your: string; bring: string }> = {
  viewer: { know: "You know", notKnow: "You do not know", your: "your", bring: "you bring" },
  owner: { know: "Knows", notKnow: "Does not know", your: "their", bring: "they bring" },
};

function stackReason(skills: ReadonlySet<string>, stack: readonly string[], perspective: MatchPerspective): StackReason {
  const unique = [...new Map(stack.map((tag) => [canonicalSkill(tag), tag] as const)).entries()];
  const known = unique.filter(([canonical]) => skills.has(canonical)).map(([, tag]) => displaySkill(tag));
  const missing = unique.filter(([canonical]) => !skills.has(canonical)).map(([, tag]) => displaySkill(tag));
  const total = unique.length;
  const s = SUBJECT[perspective];
  let sentence: string;
  if (total === 0) sentence = "The idea lists no stack technologies.";
  else if (total === 1 && known.length === 1) sentence = `${s.know} the stack technology: ${list(known)}.`;
  else if (total === 1) sentence = `${s.notKnow} the stack technology. Missing: ${list(missing)}.`;
  else if (missing.length === 0) sentence = `${s.know} all ${total} stack technologies: ${list(known)}.`;
  else if (known.length === 0) sentence = `${s.know} none of the ${total} stack technologies. Missing: ${list(missing)}.`;
  else sentence = `${s.know} ${known.length} of the ${total} stack technologies: ${list(known)}. Missing: ${list(missing)}.`;
  return { kind: "stack", known, missing, total, sentence };
}

function roleReason(skills: ReadonlySet<string>, role: string, perspective: MatchPerspective): RoleReason | null {
  const typical = roleSkills(role);
  if (typical.length === 0) return null;
  const matched = typical.filter((skill) => skills.has(skill)).map(skillLabel);
  const typicalLabels = typical.map(skillLabel);
  const s = SUBJECT[perspective];
  const owner = perspective === "owner" ? "None of their" : "None of your";
  const sentence =
    matched.length > 0
      ? `For the ${role} role ${s.bring}: ${list(matched)}.`
      : `${owner} skills are typical for the ${role} role (for example ${list(typicalLabels.slice(0, ROLE_SKILL_EXAMPLES))}).`;
  return { kind: "role", matched, typical: typicalLabels, sentence };
}

// ---------------------------------------------------------------------------
// Experience level

/** "Advanced (3–6 years)" → "Advanced". */
export function shortLevel(level: ExperienceLevel): string {
  return EXPERIENCE_LEVEL_LABELS[level].split(" (")[0] ?? level;
}

function levelReason(developer: ExperienceLevel | null, owner: ExperienceLevel | null, perspective: MatchPerspective): LevelReason {
  const viewer = perspective === "viewer";
  let sentence: string;
  if (developer === null) {
    sentence = viewer ? "Your experience level is not set." : "They have not set an experience level.";
  } else if (owner === null) {
    sentence = viewer
      ? `${shortLevel(developer)}; the owner has not set a level.`
      : `${shortLevel(developer)}; you have not set a level.`;
  } else if (developer === owner) {
    sentence = viewer ? `${shortLevel(developer)}, the same level as the owner.` : `${shortLevel(developer)}, the same level as you.`;
  } else {
    sentence = viewer
      ? `${shortLevel(developer)}; the owner is ${shortLevel(owner)}.`
      : `${shortLevel(developer)}; you are ${shortLevel(owner)}.`;
  }
  return { kind: "level", developer, owner, sentence };
}

// ---------------------------------------------------------------------------
// Time zones

/** True when the runtime knows this IANA zone. Never throws. */
export function isKnownTimeZone(zone: string | null | undefined): zone is string {
  if (!zone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** The zone's UTC offset (ms) at `instant`, from Intl (so daylight saving is right). */
function zoneOffsetMs(zone: string, instant: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(new Date(instant));
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/** The UTC instant of a local wall-clock time in `zone` (two passes settle DST changes). */
function localToUtc(zone: string, year: number, month: number, day: number, hour: number): number {
  const wall = Date.UTC(year, month, day, hour);
  const first = wall - zoneOffsetMs(zone, wall);
  const second = wall - zoneOffsetMs(zone, first);
  return second;
}

function daytimeWindow(zone: string, saturday: Date): [number, number] {
  const y = saturday.getUTCFullYear();
  const m = saturday.getUTCMonth();
  const d = saturday.getUTCDate();
  return [localToUtc(zone, y, m, d, DAYTIME_START_HOUR), localToUtc(zone, y, m, d, DAYTIME_END_HOUR)];
}

/**
 * Hours both people are in their local daytime (09:00–22:00) on the idea's Saturday,
 * each on that calendar date in their own zone. Null when either zone is missing or unknown.
 */
export function sharedDaytimeHours(zoneA: string | null, zoneB: string | null, saturday: Date): number | null {
  if (!isKnownTimeZone(zoneA) || !isKnownTimeZone(zoneB)) return null;
  const [startA, endA] = daytimeWindow(zoneA, saturday);
  const [startB, endB] = daytimeWindow(zoneB, saturday);
  const overlap = Math.min(endA, endB) - Math.max(startA, startB);
  return Math.max(0, overlap) / HOUR_MS;
}

function formatHours(hours: number): string {
  const rounded = Math.round(hours * 100) / 100;
  return `${rounded} ${rounded === 1 ? "hour" : "hours"}`;
}

function timezoneReason(developer: string | null, owner: string | null, saturday: Date, perspective: MatchPerspective): TimezoneReason {
  const viewer = perspective === "viewer";
  const hours = sharedDaytimeHours(developer, owner, saturday);
  if (hours === null) {
    const whose = !isKnownTimeZone(developer) ? (viewer ? "Your" : "Their") : viewer ? "The owner's" : "Your";
    return {
      kind: "timezone",
      hours: 0,
      known: false,
      sentence: `${whose} time zone is not set or not recognised, so shared daytime is unknown.`,
    };
  }
  const amount = hours > 0 ? `${formatHours(hours)} of shared daytime` : "No shared daytime";
  const sentence = viewer
    ? `${amount} with the owner (${owner}).`
    : `${amount} with you; they are in ${developer}.`;
  return { kind: "timezone", hours, known: true, sentence };
}

// ---------------------------------------------------------------------------
// Label and result

/**
 * Strong: at least half the stack or a skill typical for the role, and 6+ shared hours.
 * Good: at least one matching skill and 3+ shared hours. Otherwise Partial.
 */
export function fitLabel(facts: { stackKnown: number; stackTotal: number; roleMatched: number; sharedHours: number }): FitLabel {
  const halfStack = facts.stackTotal > 0 && facts.stackKnown / facts.stackTotal >= STRONG_FIT_MIN_STACK_SHARE;
  const anySkill = facts.stackKnown > 0 || facts.roleMatched > 0;
  if ((halfStack || facts.roleMatched > 0) && facts.sharedHours >= STRONG_FIT_MIN_SHARED_HOURS) return "STRONG";
  if (anySkill && facts.sharedHours >= GOOD_FIT_MIN_SHARED_HOURS) return "GOOD";
  return "PARTIAL";
}

/** Why `developer` fits `role` on this idea, as a label and sentences. */
export function matchRole({ developer, owner, idea, role, perspective = "viewer" }: MatchInput): MatchResult {
  const skills = new Set(developer.skills.map(canonicalSkill));
  const stack = stackReason(skills, idea.stack, perspective);
  const roleFit = roleReason(skills, role, perspective);
  const level = levelReason(developer.experienceLevel, owner.experienceLevel, perspective);
  const zone = timezoneReason(developer.timezone, owner.timezone, idea.weekendDate, perspective);
  const label = fitLabel({
    stackKnown: stack.known.length,
    stackTotal: stack.total,
    roleMatched: roleFit?.matched.length ?? 0,
    sharedHours: zone.hours,
  });
  const reasons: MatchReason[] = roleFit ? [stack, roleFit, level, zone] : [stack, level, zone];
  return { role, label, labelText: FIT_LABEL_TEXT[label], headline: `${FIT_LABEL_TEXT[label]} for ${role}`, reasons };
}

/** The best fit; ties go to the first in the given (slot) order. Null for an empty list. */
export function bestFit(results: readonly MatchResult[]): MatchResult | null {
  return results.reduce<MatchResult | null>(
    (best, current) => (best === null || FIT_RANK[current.label] > FIT_RANK[best.label] ? current : best),
    null,
  );
}
