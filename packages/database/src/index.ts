import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

export * from "@prisma/client";

const globalForPrisma = globalThis as unknown as { __ominiPrisma?: PrismaClient };

/**
 * Shared Prisma client (engine-free: WASM query compiler + node-postgres pool).
 * Pool size: DATABASE_POOL_MAX (default 10). Keep web + worker totals under the DB connection limit.
 */
function createClient() {
  const adapter = new PrismaPg({
    connectionString: process.env.DATABASE_URL,
    max: Number(process.env.DATABASE_POOL_MAX ?? 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  return new PrismaClient({
    adapter,
    log: process.env.LOG_LEVEL === "debug" ? ["query", "warn", "error"] : ["warn", "error"],
  });
}

export const prisma: PrismaClient = globalForPrisma.__ominiPrisma ?? createClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.__ominiPrisma = prisma;

/** Start of the current billing month in UTC. */
export const monthStart = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
