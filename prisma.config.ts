import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";

if (existsSync(".env")) process.loadEnvFile(".env");

/**
 * Runtime: the Prisma client is engine-free (WASM query compiler + node-postgres
 * driver adapter, see packages/database) — no native query engine at run time.
 *
 * Migrations: default "classic" schema engine (downloads normally on Railway / CI).
 * Set PRISMA_ENGINE=js to use the WASM schema engine via the pg adapter
 * (useful in locked-down environments, e.g. for `prisma migrate diff`).
 */
const useJs = process.env.PRISMA_ENGINE === "js";

export default defineConfig(
  useJs
    ? {
        experimental: { adapter: true },
        engine: "js",
        schema: "prisma/schema.prisma",
        migrations: { path: "prisma/migrations", seed: "tsx prisma/seed.ts" },
        async adapter() {
          const { PrismaPg } = await import("@prisma/adapter-pg");
          return new PrismaPg({ connectionString: process.env.DATABASE_URL! });
        },
      }
    : {
        schema: "prisma/schema.prisma",
        migrations: { path: "prisma/migrations", seed: "tsx prisma/seed.ts" },
      },
);
