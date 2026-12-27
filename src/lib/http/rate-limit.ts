import { sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { CommerceError } from "@/lib/commerce/errors";

/** Fixed one-minute window kept in Postgres, so it holds across serverless instances. */
export async function limitRate(key: string, perMinute: number): Promise<void> {
  const window = Math.floor(Date.now() / 60_000);
  const { rateLimits } = schema;
  const [row] = await getDb()
    .insert(rateLimits)
    .values({ key, count: 1, windowStart: window })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: {
        count: sql`case when ${rateLimits.windowStart} = ${window} then ${rateLimits.count} + 1 else 1 end`,
        windowStart: window,
      },
    })
    .returning();
  if (row!.count > perMinute) {
    throw new CommerceError("RATE_LIMITED", "Too many requests. Try again in a minute.");
  }
}

export function clientIp(request: Request): string {
  return (
    request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local"
  );
}
