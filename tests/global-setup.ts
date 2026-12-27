import path from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";

/** Prepares the separate test database once per run. */
export default async function setup(): Promise<void> {
  process.env.DATABASE_URL =
    process.env.TEST_DATABASE_URL ?? "postgres://twiggy:twiggy@localhost/twiggy_test";
  const { closeDb, getDb } = await import("../src/lib/db");
  const { seedCatalogue } = await import("../src/lib/db/seed");
  await migrate(getDb(), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  await seedCatalogue(getDb());
  await closeDb();
}
