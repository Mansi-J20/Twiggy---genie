import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import type { evalProfileSchema } from "@/lib/commerce/profile";
import type { z } from "zod";

const DAY = 24 * 60 * 60_000;
export const EVAL_TOKEN_MS = 7 * DAY;
export const PERSONAL_TOKEN_MS = 90 * DAY;

const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const generate = () => `twg_${randomBytes(32).toString("base64url")}`;

/** Returns the token once. Only its hash is kept. */
export async function issueToken(userId: string, label: string, lifetimeMs: number): Promise<string> {
  const token = generate();
  await getDb()
    .insert(schema.apiTokens)
    .values({ tokenHash: hash(token), userId, label, expiresAt: new Date(Date.now() + lifetimeMs) });
  return token;
}

export async function verifyToken(token: string): Promise<{ userId: string; expiresAt: Date } | undefined> {
  if (!/^twg_[\w-]{43}$/.test(token)) return undefined;
  const [row] = await getDb()
    .select({ userId: schema.apiTokens.userId, expiresAt: schema.apiTokens.expiresAt })
    .from(schema.apiTokens)
    .where(and(eq(schema.apiTokens.tokenHash, hash(token)), gt(schema.apiTokens.expiresAt, new Date())));
  return row;
}

export async function revokeToken(token: string): Promise<void> {
  await getDb().delete(schema.apiTokens).where(eq(schema.apiTokens.tokenHash, hash(token)));
}

/** Replaces the user's personal MCP token, so there is only ever one to keep track of. */
export async function replacePersonalToken(userId: string): Promise<string> {
  await getDb()
    .delete(schema.apiTokens)
    .where(and(eq(schema.apiTokens.userId, userId), eq(schema.apiTokens.label, "personal")));
  return issueToken(userId, "personal", PERSONAL_TOKEN_MS);
}

/** Creates a fresh user with no password, so it can only be used through its token. */
export async function createEvalUser(profile: z.output<typeof evalProfileSchema>): Promise<string> {
  const id = `eval_${randomUUID()}`;
  await getDb().transaction(async (tx) => {
    await tx.insert(schema.user).values({ id, name: "Evaluation user", email: `${id}@eval.invalid` });
    await tx.insert(schema.profiles).values({
      userId: id,
      ...profile,
      // The token contract has no address, so the test address is labelled as one.
      address: `Evaluation test address, ${profile.city}`,
      isEval: true,
    });
  });
  return issueToken(id, "eval", EVAL_TOKEN_MS);
}

