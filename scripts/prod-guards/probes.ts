import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { encode } from "next-auth/jwt";
import type { Client } from "pg";

const SESSION_COOKIE = "authjs.session-token";
const TEST_PROVIDER = "test-login";

/** What a visitor can reach. Every value must be false on a normal production build. */
export type Findings = Readonly<{
  signInFormShown: boolean;
  providerListed: boolean;
  callbackCreatesSession: boolean;
  signInActionWorks: boolean;
  gatePreviewExists: boolean;
  mockGithubUsed: boolean;
  bannerShown: boolean;
  testSignInLimitUsed: boolean;
}>;

export type Target = Readonly<{ baseUrl: string; distDir: string; secret: string; db: Client }>;

const cookiesOf = (response: Response): string[] => response.headers.getSetCookie().map((c) => c.split(";")[0] ?? "");
const hasSession = (response: Response): boolean =>
  cookiesOf(response).some((c) => c.startsWith(`${SESSION_COOKIE}=`) && c.length > SESSION_COOKIE.length + 1);
const newUsername = (): string => `guard-${randomUUID().slice(0, 8)}`;

async function userExists(db: Client, username: string): Promise<boolean> {
  return (await db.query('SELECT 1 FROM "User" WHERE username = $1', [username])).rowCount === 1;
}

/** Posts valid credentials straight to the Auth.js callback, as an attacker would. */
async function callbackCreatesSession({ baseUrl, db }: Target): Promise<boolean> {
  const csrf = await fetch(`${baseUrl}/api/auth/csrf`);
  const { csrfToken } = (await csrf.json()) as { csrfToken: string };
  const username = newUsername();
  const response = await fetch(`${baseUrl}/api/auth/callback/${TEST_PROVIDER}`, {
    method: "POST",
    redirect: "manual",
    headers: { cookie: cookiesOf(csrf).join("; ") },
    body: new URLSearchParams({ csrfToken, username, gate: "PASSED" }),
  });
  return hasSession(response) || (await userExists(db, username));
}

/** Server action ids are readable in the build output (and in client code): never a secret. */
function actionId(distDir: string, exportedName: string): string {
  const manifest = JSON.parse(readFileSync(`${distDir}/server/server-reference-manifest.json`, "utf8")) as {
    node: Record<string, { exportedName?: string }>;
  };
  const entry = Object.entries(manifest.node).find(([, value]) => value.exportedName === exportedName);
  if (!entry) throw new Error(`no server action ${exportedName} in ${distDir}`);
  return entry[0];
}

async function callAction(target: Target, name: string, path: string, body: BodyInit, cookie = ""): Promise<Response> {
  return fetch(`${target.baseUrl}${path}`, {
    method: "POST",
    redirect: "manual",
    headers: { "Next-Action": actionId(target.distDir, name), Accept: "text/x-component", Origin: target.baseUrl, cookie },
    body,
  });
}

/** Calls the testSignIn action without its form. Arguments as React encodes them: [state, FormData]. */
async function signInActionWorks(target: Target): Promise<boolean> {
  const username = newUsername();
  const body = new FormData();
  body.set("_1_username", username);
  body.set("_1_gate", "PASSED");
  body.set("0", '[{},"$K1"]');
  const response = await callAction(target, "testSignIn", "/signin", body);
  const text = await response.text();
  const refused = text.includes("Test sign-in is disabled.");
  const worked = hasSession(response) || (await userExists(target.db, username));
  if (!refused && !worked) throw new Error(`testSignIn neither refused nor worked (HTTP ${response.status}): probe is broken: ${text.slice(0, 300)}`);
  return worked;
}

/**
 * A signed-in user without a GitHub token presses "Re-check": mock mode passes them with
 * made-up numbers, the live client stores ERROR (no token) without any network call.
 */
async function mockGithubUsed(target: Target): Promise<boolean> {
  const id = randomUUID();
  const username = newUsername();
  await target.db.query('INSERT INTO "User" (id, username, "updatedAt") VALUES ($1, $2, now())', [id, username]);
  const token = await encode({ token: { sub: id, username }, secret: target.secret, salt: SESSION_COOKIE });
  await callAction(target, "recheckGate", "/settings/profile", "[]", `${SESSION_COOKIE}=${token}`);
  const { rows } = await target.db.query('SELECT "gateStatus" AS status FROM "User" WHERE id = $1', [id]);
  const status: unknown = rows[0]?.status;
  if (status !== "PASSED" && status !== "ERROR") throw new Error(`gate re-check did not run (status ${String(status)}): probe is broken`);
  return status === "PASSED";
}

/** The generous `test-sign-in` rate limit (D-030) counts only where the test sign-in exists. */
const TEST_LIMIT_ROWS = `"RateLimit" WHERE "key" LIKE 'test-sign-in:%'`;

export async function probe(target: Target): Promise<Findings> {
  await target.db.query(`DELETE FROM ${TEST_LIMIT_ROWS}`);
  const signIn = await (await fetch(`${target.baseUrl}/signin`)).text();
  if (!signIn.includes("Continue with GitHub")) throw new Error("/signin did not render");
  const providers = (await (await fetch(`${target.baseUrl}/api/auth/providers`)).json()) as Record<string, unknown>;
  // Signed out, an existing preview page redirects to /signin; otherwise a real HTTP 404 (D-027).
  const preview = await fetch(`${target.baseUrl}/dev/gate-preview`, { redirect: "manual" });
  const attempts = {
    callbackCreatesSession: await callbackCreatesSession(target),
    signInActionWorks: await signInActionWorks(target),
  };
  return {
    ...attempts,
    signInFormShown: signIn.includes("Sign in for testing"),
    providerListed: TEST_PROVIDER in providers,
    gatePreviewExists: preview.status !== 404,
    mockGithubUsed: await mockGithubUsed(target),
    bannerShown: signIn.includes("e2e-build-banner"),
    testSignInLimitUsed: ((await target.db.query(`SELECT 1 FROM ${TEST_LIMIT_ROWS}`)).rowCount ?? 0) > 0,
  };
}
