import "server-only";
import { db } from "@/server/db";

/** The user's GitHub OAuth access token (Account.access_token), or null. Never logged. */
export async function loadGithubToken(userId: string): Promise<string | null> {
  const account = await db.account.findFirst({
    where: { userId, provider: "github" },
    select: { access_token: true },
    orderBy: { updatedAt: "desc" },
  });
  return account?.access_token ?? null;
}
