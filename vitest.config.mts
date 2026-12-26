import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // Each test file gets its own in-memory Postgres (PGlite), so files can run in parallel safely.
    // DATABASE_URL is blanked so a developer's .env.local can never point the tests at a real database.
    // To run the same suite on real Postgres (already migrated and seeded), opt in with TEST_DATABASE_URL.
    env: { PGLITE_DIR: "memory", SIM_SPEED: "12", DATABASE_URL: process.env.TEST_DATABASE_URL ?? "", GENIE_BRAIN: "rules" },
  },
});
