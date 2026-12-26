/**
 * Loads data/restaurants.json and data/dishes.json into the database (idempotent upsert)
 * and creates the three demo logins. Restaurant descriptions pass through the injection
 * filter on the way in; the report lists every restaurant whose text was neutralised.
 */
const { getDb } = await import("../src/db/client");
const { seedCatalogue, seedDemoUsers } = await import("../src/db/seed");

const db = await getDb();
const report = await seedCatalogue(db);
const demoUsers = await seedDemoUsers(db);
console.log(JSON.stringify({ ...report, demo_users: demoUsers }, null, 2));
process.exit(0);
