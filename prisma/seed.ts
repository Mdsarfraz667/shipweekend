/**
 * Development seed: `pnpm db:seed` (or `pnpm exec prisma db seed`).
 * Builds the Prisma client the same way src/server/db.ts does (Prisma 7 + pg adapter)
 * but without the `server-only` import, which only resolves inside Next.js.
 * Refuses to run in production or against a database whose name does not look like
 * a dev/test database (see prisma/seed/guard.ts). Safe to run repeatedly.
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { assertNotProduction } from "./seed/guard";
import { seedDatabase, type SeedSummary } from "./seed/run";

function printSummary(summary: SeedSummary): void {
  const lines = [
    `Seeded database "${summary.database}".`,
    "",
    "Ideas and teams:",
    ...summary.teams.map((t) => `  - ${t.stage}: "${t.title}" (owner ${t.owner}, ${t.members} member${t.members === 1 ? "" : "s"})`),
    "",
    `Rows: ${Object.entries(summary.counts).map(([k, v]) => `${k} ${v}`).join(", ")}`,
    "",
    "Sign in at /signin with the test sign-in form (needs ENABLE_TEST_LOGIN=true and GITHUB_API_MODE=mock):",
    `  passes the gate : ${summary.users.passed.join(", ")}`,
    `  fails the gate  : ${summary.users.failed.join(", ")}`,
    `  not checked yet : ${summary.users.unchecked.join(", ")}`,
    "Pick the gate option that matches the user: the form rewrites the stored gate numbers.",
    "Try: seed-eve (owner of the full, started team), seed-ana (pending requests to review),",
    "seed-finn (shipped demo, reliability score), seed-hugo (failing gate panel).",
  ];
  console.info(lines.join("\n"));
}

async function main(): Promise<void> {
  assertNotProduction(process.env);
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set. Copy .env.example to .env and fill it in.");
  const client = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  try {
    printSummary(await seedDatabase(client));
  } finally {
    await client.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
