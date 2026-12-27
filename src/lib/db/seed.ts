import { readFileSync } from "node:fs";
import path from "node:path";
import { sql, getTableColumns } from "drizzle-orm";
import { z } from "zod";
import { schema, type Db } from "./index";

const restaurantRow = z.strictObject({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string().regex(/^\d\d:\d\d-\d\d:\d\d$/),
  is_open: z.boolean(),
  price_band: z.number().int(),
});
const dishRow = z.strictObject({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string()),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number(),
});

/** Reads the supplied JSON files, which are the source of truth. The CSV copies are not used. */
export function readDataset(dir = path.join(process.cwd(), "data")) {
  const read = (file: string) => JSON.parse(readFileSync(path.join(dir, file), "utf8")) as unknown;
  return {
    restaurants: z.array(restaurantRow).length(120).parse(read("restaurants.json")),
    dishes: z.array(dishRow).length(3000).parse(read("dishes.json")),
  };
}

/** Inserts or refreshes the catalogue. Safe to run again. */
export async function seedCatalogue(db: Db): Promise<{ restaurants: number; dishes: number }> {
  const data = readDataset();
  const restaurants = data.restaurants.map((r) => ({
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    description: r.description,
    lat: r.lat,
    lng: r.lng,
    rating: r.rating,
    openHours: r.open_hours,
    isOpen: r.is_open,
    priceBand: r.price_band,
  }));
  const dishes = data.dishes.map((d) => ({
    id: d.id,
    restaurantId: d.restaurant_id,
    name: d.name,
    vegType: d.veg_type,
    jainFriendly: d.jain_friendly,
    spiceLevel: d.spice_level,
    allergens: d.allergens,
    price: d.price,
    prepMinutes: d.prep_minutes,
    rating: d.rating,
  }));

  await db.transaction(async (tx) => {
    await tx
      .insert(schema.restaurants)
      .values(restaurants)
      .onConflictDoUpdate({ target: schema.restaurants.id, set: replaceAll(schema.restaurants) });
    for (let i = 0; i < dishes.length; i += 500) {
      await tx
        .insert(schema.dishes)
        .values(dishes.slice(i, i + 500))
        .onConflictDoUpdate({ target: schema.dishes.id, set: replaceAll(schema.dishes) });
    }
  });
  return { restaurants: restaurants.length, dishes: dishes.length };
}

function replaceAll(table: typeof schema.restaurants | typeof schema.dishes) {
  return Object.fromEntries(
    Object.entries(getTableColumns(table))
      .filter(([key]) => key !== "id")
      .map(([key, column]) => [key, sql.raw(`excluded."${column.name}"`)]),
  );
}
