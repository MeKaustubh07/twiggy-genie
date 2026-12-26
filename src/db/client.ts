import { mkdirSync } from "node:fs";
import path from "node:path";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";

/**
 * One database handle for the whole process.
 *
 * - DATABASE_URL set   → real Postgres (Neon in production) through node-postgres.
 * - DATABASE_URL unset → PGlite, Postgres compiled to WASM, in a local folder. Same SQL,
 *   same migrations, no Docker or account needed to run the project or its tests.
 */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const globalStore = globalThis as unknown as { __twiggyDb?: Promise<Db> };

export function getDb(): Promise<Db> {
  globalStore.__twiggyDb ??= connect().catch((error) => {
    globalStore.__twiggyDb = undefined; // do not cache a failed connection: let the next request retry
    throw error;
  });
  return globalStore.__twiggyDb;
}

/** Test hook: point the process at a fresh in-memory database. */
export function resetDbForTests(): void {
  globalStore.__twiggyDb = undefined;
}

/**
 * node-postgres verifies the server certificate in full for sslmode=require today, and warns that a
 * later major version will weaken that. Asking for verify-full by name keeps the strict check.
 */
export const strictTls = (url: string) => url.replace(/([?&])sslmode=require\b/, "$1sslmode=verify-full");

export function migrationsFolder(): string {
  return path.join(process.cwd(), "drizzle");
}

async function connect(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const { Pool } = await import("pg");
    // Small pool: serverless instances are many and short-lived; Neon's pooler does the fan-in.
    const pool = new Pool({ connectionString: strictTls(url), max: Number(process.env.PG_POOL_MAX ?? 5) });
    return drizzle(pool, { schema }) as unknown as Db;
  }

  // Serverless file systems are read-only and per-instance: an embedded database there would lose every token and order.
  if (process.env.VERCEL) throw new Error("DATABASE_URL is required in production. Set it to a Postgres connection string (for example Neon).");
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const dataDir = process.env.PGLITE_DIR ?? path.join(process.cwd(), ".data", "pglite");
  if (dataDir !== "memory") mkdirSync(path.dirname(dataDir), { recursive: true });
  const client = dataDir === "memory" ? new PGlite() : new PGlite(dataDir);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: migrationsFolder() });
  const { seedIfEmpty } = await import("./seed");
  await seedIfEmpty(db as unknown as Db);
  return db as unknown as Db;
}
