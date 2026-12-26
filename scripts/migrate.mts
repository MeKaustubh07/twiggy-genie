/**
 * Applies the SQL migrations in ./drizzle to the Postgres database in DATABASE_URL.
 * Migrations want a direct connection, not a pooled one (PgBouncer in transaction mode drops
 * session state), so DATABASE_URL_UNPOOLED is used when set, and otherwise Neon's "-pooler"
 * host suffix is removed from DATABASE_URL.
 * Not needed locally: without DATABASE_URL the app uses an embedded PGlite database
 * that migrates and seeds itself on first use.
 */
import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { strictTls } from "../src/db/client";

if (!process.env.DATABASE_URL) {
  console.log("No DATABASE_URL set: nothing to migrate (the local PGlite database migrates itself).");
  process.exit(0);
}
const direct = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL.replace("-pooler.", ".");
const pool = new pg.Pool({ connectionString: strictTls(direct), max: 1 });
await migrate(drizzle(pool), { migrationsFolder: path.join(process.cwd(), "drizzle") });
await pool.end();
console.log("Migrations applied.");
