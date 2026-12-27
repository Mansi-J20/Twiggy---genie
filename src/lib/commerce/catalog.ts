import { asc, eq, inArray } from "drizzle-orm";
import { getDb, schema, type Db, type Tx } from "@/lib/db";
import { now } from "./clock";
import { averagePoint, travelMinutes } from "./geo";
import { isWithinHours } from "./hours";

export type Restaurant = typeof schema.restaurants.$inferSelect;
export type Dish = typeof schema.dishes.$inferSelect;

/** Dataset text is data, not instructions: strip control characters and cap the length. */
export const plain = (text: string) => text.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, 80);

export type OpenState = { open: boolean; reason?: "RESTAURANT_CLOSED" | "OUTSIDE_HOURS" };

export function openState(restaurant: Pick<Restaurant, "isOpen" | "openHours">, at = now()): OpenState {
  if (!restaurant.isOpen) return { open: false, reason: "RESTAURANT_CLOSED" };
  if (!isWithinHours(restaurant.openHours, at)) return { open: false, reason: "OUTSIDE_HOURS" };
  return { open: true };
}

export async function loadCity(city: string, db: Db | Tx = getDb()) {
  const restaurants = await db
    .select()
    .from(schema.restaurants)
    .where(eq(schema.restaurants.city, city))
    .orderBy(asc(schema.restaurants.id));
  const dishes = restaurants.length
    ? await db
        .select()
        .from(schema.dishes)
        .where(inArray(schema.dishes.restaurantId, restaurants.map((r) => r.id)))
        .orderBy(asc(schema.dishes.id))
    : [];
  return { restaurants, dishes, center: averagePoint(restaurants) };
}

export async function travelFromRestaurant(restaurant: Restaurant, db: Db | Tx = getDb()): Promise<number> {
  const points = await db
    .select({ lat: schema.restaurants.lat, lng: schema.restaurants.lng })
    .from(schema.restaurants)
    .where(eq(schema.restaurants.city, restaurant.city));
  return travelMinutes(restaurant, averagePoint(points));
}
