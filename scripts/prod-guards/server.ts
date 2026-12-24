import { spawn, spawnSync } from "node:child_process";

const START_TIMEOUT_MS = 60_000;
const POLL_MS = 250;

type Env = Readonly<Record<string, string>>;

/** Runs a command to the end; returns its exit code and combined output. */
export function run(command: string, args: readonly string[], env: Env): { code: number; output: string } {
  const result = spawnSync(command, args, { env: { ...process.env, ...env }, encoding: "utf8", timeout: 300_000 });
  return { code: result.status ?? 1, output: `${result.stdout}${result.stderr}` };
}

async function waitUntilUp(url: string, hasExited: () => boolean): Promise<void> {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (hasExited()) throw new Error("the server exited before it was ready");
    try {
      await fetch(url);
      return;
    } catch {
      await pause();
    }
  }
  throw new Error(`no answer from ${url} within ${START_TIMEOUT_MS} ms`);
}

const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, POLL_MS));

function groupIsAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Stops the whole process group and waits until it is gone. `pnpm` exits before the server
 * it started, and a closing server still answers on kept-alive connections, so waiting for
 * `pnpm` or for the port would let the next probes talk to the old server.
 */
async function stopGroup(pid: number): Promise<void> {
  if (groupIsAlive(pid)) process.kill(-pid, "SIGTERM");
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (groupIsAlive(pid)) {
    if (Date.now() > deadline) throw new Error(`the server (process group ${pid}) did not stop`);
    await pause();
  }
}

/** Starts a server, runs `action`, and always stops the server (and its children) again. */
export async function withServer<T>(args: readonly string[], env: Env, url: string, action: () => Promise<T>): Promise<T> {
  // An answer before we start means the probes would talk to somebody else's server.
  const occupied = await fetch(url).then(() => true, () => false);
  if (occupied) throw new Error(`${url} is already in use`);

  const child = spawn("pnpm", args, { env: { ...process.env, ...env }, stdio: "ignore", detached: true });
  try {
    await waitUntilUp(url, () => child.exitCode !== null);
    return await action();
  } finally {
    if (child.pid) await stopGroup(child.pid);
  }
}
