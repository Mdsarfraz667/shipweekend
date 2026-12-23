import NextAuth, { type DefaultSession, type NextAuthConfig } from "next-auth";
import type { Adapter } from "next-auth/adapters";
import type { Provider } from "next-auth/providers";
import Credentials from "next-auth/providers/credentials";
import GitHub from "next-auth/providers/github";
import { PrismaAdapter } from "@auth/prisma-adapter";
import { after } from "next/server";
import { createLogger } from "@/lib/logger";
import { authLogger } from "@/server/auth/auth-logger";
import { getDeps } from "@/server/deps";
import { checkGateAfterSignIn } from "@/server/gate/after-sign-in";
import { isTestLoginEnabled } from "@/config/env";
import { db } from "@/server/db";
import { testLoginSchema, upsertTestUser } from "@/server/auth/test-login";

declare module "next-auth" {
  interface Session {
    user: { id: string; username: string | null } & DefaultSession["user"];
  }
  interface User {
    username?: string | null;
    githubId?: string | null;
  }
}

export const TEST_LOGIN_PROVIDER_ID = "test-login";

function githubProvider(): Provider {
  return GitHub({
    // Exactly these scopes (docs/PLAN.md §5). The token lands in Account.access_token.
    authorization: { params: { scope: "read:user user:email" } },
    profile(profile) {
      return {
        id: String(profile.id),
        name: profile.name ?? profile.login,
        email: profile.email,
        image: profile.avatar_url,
        username: profile.login,
        githubId: String(profile.id),
      };
    },
  });
}

/** Username-only sign-in for development and Playwright. Never exists in production (D-006). */
function testLoginProvider(): Provider {
  return Credentials({
    id: TEST_LOGIN_PROVIDER_ID,
    name: "Test sign-in",
    credentials: { username: {}, gate: {} },
    async authorize(credentials) {
      if (!isTestLoginEnabled()) return null;
      const parsed = testLoginSchema.safeParse(credentials);
      if (!parsed.success) return null;
      return upsertTestUser(parsed.data, new Date());
    },
  });
}

// The literal comparison removes testLoginProvider() from a normal build (D-032).
const providers: Provider[] = process.env.APP_BUILD_KIND !== "production" && isTestLoginEnabled()
  ? [githubProvider(), testLoginProvider()]
  : [githubProvider()];

/**
 * Runs the GitHub experience gate check after the sign-in response is sent, so a
 * slow or failing GitHub never blocks or breaks sign-in (errors are stored as ERROR).
 */
function scheduleGateCheck(userId: string): void {
  const task = () => checkGateAfterSignIn(userId, getDeps());
  try {
    after(task);
  } catch {
    // Outside a request scope `after` is unavailable: run it detached instead.
    void task();
  }
}

const log = createLogger("auth");

const config: NextAuthConfig = {
  logger: authLogger,
  // The generated client lives in src/generated/prisma, not @prisma/client, so the
  // adapter's parameter type does not match nominally; the runtime API is identical.
  adapter: PrismaAdapter(db as unknown as Parameters<typeof PrismaAdapter>[0]) as Adapter,
  session: { strategy: "jwt" },
  providers,
  pages: { signIn: "/signin" },
  callbacks: {
    jwt({ token, user }) {
      if (user) {
        token.sub = user.id;
        token.username = user.username ?? null;
      }
      return token;
    },
    session({ session, token }) {
      const username = typeof token.username === "string" ? token.username : null;
      return { ...session, user: { ...session.user, id: token.sub ?? "", username } };
    },
  },
  events: {
    // Keep the GitHub login and avatar current on every GitHub sign-in.
    async signIn({ user, account, profile }) {
      if (account?.provider !== "github" || !user.id || !profile) return;
      const login = typeof profile.login === "string" ? profile.login : null;
      try {
        await db.user.update({
          where: { id: user.id },
          data: {
            ...(login ? { username: login } : {}),
            githubId: account.providerAccountId,
            ...(typeof profile.avatar_url === "string" ? { image: profile.avatar_url } : {}),
          },
        });
      } catch (error) {
        log.error("could not refresh GitHub profile", { userId: user.id, error });
      }
      scheduleGateCheck(user.id);
    },
  },
};

export const { handlers, auth, signIn, signOut } = NextAuth(config);
