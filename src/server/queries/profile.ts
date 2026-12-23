import "server-only";
import { cache } from "react";
import type { Availability, ExperienceLevel } from "@/generated/prisma/enums";
import { db } from "@/server/db";
import { GITHUB_LOGIN_PATTERN } from "@/server/auth/test-login";

/** What anyone (signed out too) may see about a developer. Never email, tokens or gate numbers. */
export type PublicProfile = {
  username: string;
  name: string | null;
  image: string | null;
  bio: string | null;
  skills: string[];
  experienceLevel: ExperienceLevel | null;
  timezone: string | null;
  availability: Availability | null;
  /** Stored gate result is PASSED. Only the boolean leaves the server, never the numbers. */
  verified: boolean;
  memberSince: Date;
};

const PUBLIC_SELECT = {
  username: true,
  name: true,
  image: true,
  bio: true,
  skills: true,
  experienceLevel: true,
  timezone: true,
  availability: true,
  gateStatus: true,
  createdAt: true,
} as const;

const MAX_USERNAME_LENGTH = 39;

export function isPlausibleUsername(value: string): boolean {
  return value.length > 0 && value.length <= MAX_USERNAME_LENGTH && GITHUB_LOGIN_PATTERN.test(value);
}

/**
 * Public profile by username. GitHub logins are case-insensitive, so "/u/Octo"
 * finds "octo": an exact match wins, otherwise the oldest case-insensitive match.
 * The caller redirects to the canonical spelling when it differs.
 * Memoised per request so generateMetadata and the page share one query.
 */
export const getPublicProfile = cache(async (username: string): Promise<PublicProfile | null> => {
  if (!isPlausibleUsername(username)) return null;

  const row =
    (await db.user.findUnique({ where: { username }, select: PUBLIC_SELECT })) ??
    (await db.user.findFirst({
      where: { username: { equals: username, mode: "insensitive" } },
      orderBy: { createdAt: "asc" },
      select: PUBLIC_SELECT,
    }));
  if (!row || row.username === null) return null;

  return {
    username: row.username,
    name: row.name,
    image: row.image,
    bio: row.bio,
    skills: row.skills,
    experienceLevel: row.experienceLevel,
    timezone: row.timezone,
    availability: row.availability,
    verified: row.gateStatus === "PASSED",
    memberSince: row.createdAt,
  };
});

export type EditableProfile = {
  username: string | null;
  bio: string | null;
  skills: string[];
  experienceLevel: ExperienceLevel | null;
  timezone: string | null;
  availability: Availability | null;
  profileCompletedAt: Date | null;
};

/** The signed-in user's own profile fields, for the edit forms. */
export async function getEditableProfile(userId: string): Promise<EditableProfile | null> {
  return db.user.findUnique({
    where: { id: userId },
    select: {
      username: true,
      bio: true,
      skills: true,
      experienceLevel: true,
      timezone: true,
      availability: true,
      profileCompletedAt: true,
    },
  });
}

export type EmailSettings = { email: string | null; emailNotifications: boolean };

/** The signed-in user's own address and email switch (D-033). Never use it for another user. */
export async function getEmailSettings(userId: string): Promise<EmailSettings | null> {
  return db.user.findUnique({ where: { id: userId }, select: { email: true, emailNotifications: true } });
}
