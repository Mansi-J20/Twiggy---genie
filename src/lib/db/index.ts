import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const globalStore = globalThis as unknown as { twiggyPool?: Pool };

function pool(): Pool {
  if (!globalStore.twiggyPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error("DATABASE_URL is not set");
    globalStore.twiggyPool = new Pool({ connectionString, max: 10, idleTimeoutMillis: 10_000 });
  }
  return globalStore.twiggyPool;
}

let instance: Db | undefined;

/** Connects on first use, so a build without a database still works. */
export function getDb(): Db {
  instance ??= drizzle(pool(), { schema });
  return instance;
}

export async function closeDb(): Promise<void> {
  await globalStore.twiggyPool?.end();
  globalStore.twiggyPool = undefined;
  instance = undefined;
}

export { schema };
