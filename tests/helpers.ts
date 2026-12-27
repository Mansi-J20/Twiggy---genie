import { readDataset } from "@/lib/db/seed";
import { createEvalUser, verifyToken } from "@/lib/auth/tokens";
import { evalProfileSchema } from "@/lib/commerce/profile";
import { CommerceError } from "@/lib/commerce/errors";

export const dataset = readDataset();
/** Sunday 27 December 2026, 14:00 in India: every restaurant with is_open and day hours is open. */
export const DAYTIME = new Date("2026-12-27T14:00:00+05:30");
export const at = (time: string) => new Date(`2026-12-27T${time}+05:30`);

type ProfileInput = Partial<{ diet: string; allergens: string[]; city: string; budget: number }>;

export async function newUser(input: ProfileInput = {}): Promise<{ userId: string; token: string }> {
  const profile = evalProfileSchema.parse({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 10_000, ...input });
  const token = await createEvalUser(profile);
  return { token, userId: (await verifyToken(token))!.userId };
}

/** The refusal code of a call, or "ok" when it succeeds. */
export async function codeOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return "ok";
  } catch (error) {
    if (error instanceof CommerceError) return error.code;
    throw error;
  }
}
