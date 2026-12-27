import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema, type Db, type Tx } from "@/lib/db";
import { normalizeAllergens } from "./allergens";
import { DIETS, type Diet } from "./eligibility";
import { CommerceError } from "./errors";

export const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const;

const CITY_ALIASES: Record<string, (typeof CITIES)[number]> = {
  bangalore: "Bengaluru",
  bombay: "Mumbai",
  "new delhi": "Delhi",
  madras: "Chennai",
  ...Object.fromEntries(CITIES.map((city) => [city.toLowerCase(), city])),
};

const DIET_ALIASES: Record<string, Diet> = {
  vegetarian: "veg",
  "non-veg": "nonveg",
  "non veg": "nonveg",
  "non-vegetarian": "nonveg",
  ...Object.fromEntries(DIETS.map((diet) => [diet, diet])),
};

const choice = <T extends string>(aliases: Record<string, T>, options: readonly string[]) =>
  z.string().transform((value, ctx): T => {
    const found = Object.hasOwn(aliases, value.trim().toLowerCase())
      ? aliases[value.trim().toLowerCase()]
      : undefined;
    if (found) return found;
    ctx.addIssue({ code: "custom", message: `must be one of: ${options.join(", ")}` });
    return z.NEVER;
  });

export const profileFields = {
  diet: choice(DIET_ALIASES, DIETS),
  allergens: z.array(z.string().trim().min(1).max(40)).max(20).transform(normalizeAllergens),
  city: choice(CITY_ALIASES, CITIES),
  budget: z.number().positive().max(1_000_000),
};

export const evalProfileSchema = z.object(profileFields);
export const profileSchema = z.object({
  ...profileFields,
  address: z.string().trim().min(5).max(300),
});

export type Profile = {
  userId: string;
  diet: Diet;
  allergens: string[];
  city: string;
  address: string;
  budget: number;
};

export async function findProfile(userId: string, db: Db | Tx = getDb()): Promise<Profile | undefined> {
  const [row] = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, userId));
  return row;
}

export async function requireProfile(userId: string, db: Db | Tx = getDb()): Promise<Profile> {
  const profile = await findProfile(userId, db);
  if (!profile) {
    throw new CommerceError("PROFILE_REQUIRED", "Complete your profile (diet, allergens, city, address, budget) first.");
  }
  return profile;
}

export async function saveProfile(userId: string, input: Omit<Profile, "userId">): Promise<Profile> {
  const values = { ...input, updatedAt: new Date() };
  const [row] = await getDb()
    .insert(schema.profiles)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: schema.profiles.userId, set: values })
    .returning();
  return row!;
}
