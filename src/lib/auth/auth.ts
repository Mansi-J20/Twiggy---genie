import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { getDb, schema } from "@/lib/db";
import { appUrl } from "@/lib/http/app-url";

function create() {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 24) throw new Error("BETTER_AUTH_SECRET must be set to a long random string");
  return betterAuth({
    secret,
    baseURL: appUrl(),
    database: drizzleAdapter(getDb(), { provider: "pg", schema }),
    emailAndPassword: { enabled: true, minPasswordLength: 8, maxPasswordLength: 128 },
    session: { expiresIn: 60 * 60 * 24 * 7 },
    plugins: [nextCookies()],
  });
}

let instance: ReturnType<typeof create> | undefined;

/** Created on first use, so the build does not need the secret or a database. */
export function getAuth() {
  instance ??= create();
  return instance;
}
