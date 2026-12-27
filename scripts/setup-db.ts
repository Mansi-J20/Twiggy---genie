/** Creates or updates the tables, then loads the dataset. Safe to run again. */
import path from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { closeDb, getDb } from "../src/lib/db";
import { seedCatalogue } from "../src/lib/db/seed";
import { loadEnv } from "./env";

loadEnv();
await migrate(getDb(), { migrationsFolder: path.join(process.cwd(), "drizzle") });
const counts = await seedCatalogue(getDb());
console.log(`Database ready: ${counts.restaurants} restaurants, ${counts.dishes} dishes.`);
await closeDb();
