import { networkInterfaces } from "node:os";

const TIMEOUT_MS = 5_000;

/** This machine's first address that other machines could use; null when it has none. */
export function lanAddress(): string | null {
  const addresses = Object.values(networkInterfaces()).flatMap((list) => list ?? []);
  return addresses.find(({ family, internal }) => family === "IPv4" && !internal)?.address ?? null;
}

/** Does the server on `port` answer on that address? A refused or unanswered connection is a no. */
export async function answersOn(address: string, port: string): Promise<boolean> {
  try {
    await fetch(`http://${address}:${port}/signin`, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "manual" });
    return true;
  } catch {
    return false;
  }
}
