import { existsSync } from "node:fs";

/** Loads .env.local when it exists. Variables that are already set win. */
export function loadEnv(): void {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
}
