import type { Skill } from "@/config/profile";

/**
 * Fixed, documented rules for explainable teammate matching (docs/FEATURES.md F-12).
 * No weights: a label comes from the thresholds below, and every reason is shown.
 */

/** Local "daytime" on the idea's Saturday, in whole hours (09:00–22:00). */
export const DAYTIME_START_HOUR = 9;
export const DAYTIME_END_HOUR = 22;

/** "Strong fit" needs at least this many hours of shared daytime with the owner. */
export const STRONG_FIT_MIN_SHARED_HOURS = 6;
/** "Good fit" needs at least this many hours of shared daytime with the owner. */
export const GOOD_FIT_MIN_SHARED_HOURS = 3;
/** "Strong fit" needs at least this share of the idea's stack (or a skill typical for the role). */
export const STRONG_FIT_MIN_STACK_SHARE = 0.5;

/** How many of a role's typical skills a sentence names when the developer has none of them. */
export const ROLE_SKILL_EXAMPLES = 3;

/** Keywords shorter than this must equal a whole word of the role name ("qa", "ui", "api"). */
export const ROLE_KEYWORD_SUBSTRING_MIN_LENGTH = 6;

/**
 * Other spellings of a skill, after normalisation (lowercase, letters and digits only,
 * "#" → "sharp", "+" → "plus"). Skill ids and labels match without being listed here.
 */
export const SKILL_ALIASES: Readonly<Record<string, Skill>> = {
  ts: "typescript",
  js: "javascript",
  golang: "go",
  node: "nodejs",
  next: "nextjs",
  reactjs: "react",
  vuejs: "vue",
  postgresql: "postgres",
  pg: "postgres",
  mongo: "mongodb",
  rubyonrails: "rails",
  k8s: "kubernetes",
  ml: "machine-learning",
  reactnative: "react-native",
};

export type RoleSkillGroup = {
  /** Words in a role name that point to this group (after normalisation). */
  keywords: readonly string[];
  /** Skills typical for the group, most typical first. */
  skills: readonly Skill[];
};

/**
 * Role name → typical skills. A role name can match several groups ("Full-stack");
 * a name that matches none ("Developer", "Hacker") adds no role reason.
 */
export const ROLE_SKILL_GROUPS: Readonly<Record<string, RoleSkillGroup>> = {
  frontend: {
    keywords: ["frontend", "fullstack", "web", "client"],
    skills: ["typescript", "javascript", "react", "nextjs", "vue", "svelte", "angular"],
  },
  backend: {
    keywords: ["backend", "fullstack", "api", "server"],
    skills: [
      "nodejs", "go", "python", "java", "ruby", "php", "rust", "csharp", "kotlin",
      "django", "rails", "postgres", "mysql", "mongodb", "redis", "graphql",
    ],
  },
  mobile: {
    keywords: ["mobile", "ios", "android"],
    skills: ["react-native", "flutter", "ios", "android", "swift", "kotlin"],
  },
  design: {
    keywords: ["design", "designer", "ux", "ui"],
    skills: ["ui-design", "ux-research"],
  },
  data: {
    keywords: ["data", "ml", "ai", "analytics", "machinelearning"],
    skills: ["machine-learning", "data-engineering", "python"],
  },
  devops: {
    keywords: ["devops", "ops", "infra", "infrastructure", "sre", "cloud", "platform"],
    skills: ["devops", "docker", "kubernetes", "aws"],
  },
  qa: {
    keywords: ["qa", "test", "tester", "testing", "quality"],
    skills: ["testing"],
  },
  docs: {
    keywords: ["docs", "documentation", "writer", "writing"],
    skills: ["technical-writing"],
  },
};
