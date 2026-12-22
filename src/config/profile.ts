import type { Availability, ExperienceLevel } from "@/generated/prisma/enums";

/** Profile limits shared by the service (validation) and the forms (hints, maxLength). */
export const PROFILE_LIMITS = {
  bioMaxLength: 500,
  skillsMin: 1,
  skillsMax: 15,
} as const;

/**
 * The fixed skill list. Stored values are the lowercase ids; labels are for display.
 * Skills are the input for future team matching, so free text is not allowed.
 */
export const SKILL_LABELS = {
  typescript: "TypeScript",
  javascript: "JavaScript",
  python: "Python",
  go: "Go",
  rust: "Rust",
  java: "Java",
  kotlin: "Kotlin",
  swift: "Swift",
  csharp: "C#",
  php: "PHP",
  ruby: "Ruby",
  react: "React",
  nextjs: "Next.js",
  vue: "Vue",
  svelte: "Svelte",
  angular: "Angular",
  nodejs: "Node.js",
  django: "Django",
  rails: "Rails",
  postgres: "PostgreSQL",
  mysql: "MySQL",
  mongodb: "MongoDB",
  redis: "Redis",
  graphql: "GraphQL",
  docker: "Docker",
  kubernetes: "Kubernetes",
  aws: "AWS",
  devops: "DevOps",
  "machine-learning": "Machine learning",
  "data-engineering": "Data engineering",
  ios: "iOS",
  android: "Android",
  "react-native": "React Native",
  flutter: "Flutter",
  "ui-design": "UI design",
  "ux-research": "UX research",
  testing: "Testing",
  security: "Security",
  "product-management": "Product management",
  "technical-writing": "Technical writing",
} as const satisfies Record<string, string>;

export type Skill = keyof typeof SKILL_LABELS;

export const SKILLS = Object.keys(SKILL_LABELS) as [Skill, ...Skill[]];

export function isSkill(value: string): value is Skill {
  return Object.hasOwn(SKILL_LABELS, value);
}

export function skillLabel(skill: string): string {
  return isSkill(skill) ? SKILL_LABELS[skill] : skill;
}

/** Labels for every Prisma ExperienceLevel value (the Record type forces completeness). */
export const EXPERIENCE_LEVEL_LABELS: Record<ExperienceLevel, string> = {
  BEGINNER: "Beginner (under 1 year)",
  INTERMEDIATE: "Intermediate (1–3 years)",
  ADVANCED: "Advanced (3–6 years)",
  EXPERT: "Expert (6+ years)",
};

export const EXPERIENCE_LEVELS = Object.keys(EXPERIENCE_LEVEL_LABELS) as [ExperienceLevel, ...ExperienceLevel[]];

/** Labels for every Prisma Availability value. */
export const AVAILABILITY_LABELS: Record<Availability, string> = {
  FULL_WEEKEND: "The full weekend",
  SATURDAY_ONLY: "Saturday only",
  SUNDAY_ONLY: "Sunday only",
  FLEXIBLE: "Flexible",
};

export const AVAILABILITIES = Object.keys(AVAILABILITY_LABELS) as [Availability, ...Availability[]];

/**
 * Valid IANA time zones: the runtime's list plus "UTC" (Node's list omits it).
 * A function, not a constant, so client bundles never compute it; the server
 * renders the options and passes them down.
 */
export function timeZones(): string[] {
  const zones = Intl.supportedValuesOf("timeZone");
  return zones.includes("UTC") ? zones : ["UTC", ...zones];
}

let timeZoneSet: Set<string> | null = null;

export function isValidTimeZone(value: string): boolean {
  timeZoneSet ??= new Set(timeZones());
  return timeZoneSet.has(value);
}
