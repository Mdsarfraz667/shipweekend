import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import type { PoolConfig } from "pg";
import { DB_TIMEOUTS } from "@/config/database";
import { PrismaClient } from "@/generated/prisma/client";

/** `overrides` lets tests use short limits and a small pool. */
export function createDbClient(connectionString: string, overrides: PoolConfig = {}): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString, ...DB_TIMEOUTS, ...overrides }) });
}

function createClient(): PrismaClient {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set. Copy .env.example to .env and fill it in.");
  }
  return createDbClient(connectionString);
}

// One client per process, reused across hot reloads in development.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const db: PrismaClient = globalForPrisma.prisma ?? createClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = db;
}
