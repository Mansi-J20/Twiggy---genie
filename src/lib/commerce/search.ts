import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { normalizeAllergens } from "./allergens";
import { loadCity, openState, plain, travelFromRestaurant, type Dish, type Restaurant } from "./catalog";
import { now } from "./clock";
import { judgeDish, type Verdict } from "./eligibility";
import { CommerceError } from "./errors";
import { etaMinutes, travelMinutes } from "./geo";
import type { Profile } from "./profile";

export const SPICY_FROM = 3;

export type SearchFilters = {
  query?: string;
  cuisine?: string;
  veg_only?: boolean;
  max_price?: number;
  min_rating?: number;
  min_spice?: number;
  max_spice?: number;
  max_eta_minutes?: number;
  avoid_allergens?: string[];
  limit?: number;
};

const FILLER = new Set(
  ("a an and any the of for with without in on to me my i some something food dish dishe meal order please want get " +
    "veg vegetarian spicy mild light lunch dinner breakfast snack from restaurant good nice best").split(" "),
);
const CATEGORY: Record<string, string> = { dessert: "desserts", sweet: "desserts" };

export function queryTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .map((word) => (word.length > 3 ? word.replace(/s$/, "") : word))
    .filter((word) => word && !FILLER.has(word));
}

function matchesText(tokens: string[], restaurant: Restaurant, dish: Dish): boolean {
  const haystack = ` ${dish.name} ${restaurant.name} ${restaurant.cuisine} `.toLowerCase();
  // A number must match a whole word, so "House 7" is not found inside "House 74".
  return tokens.every((token) => haystack.includes(/^\d+$/.test(token) ? ` ${token} ` : (CATEGORY[token] ?? token)));
}

export function describeDish(dish: Dish, verdict: Verdict) {
  return {
    dish_id: dish.id,
    name: plain(dish.name),
    price: dish.price,
    veg_type: dish.vegType,
    jain_friendly: dish.jainFriendly,
    spice_level: dish.spiceLevel,
    labelled_allergens: dish.allergens,
    prep_minutes: dish.prepMinutes,
    rating: dish.rating,
    ...(verdict.status === "allowed" && verdict.dataWarning ? { data_warning: verdict.dataWarning } : {}),
  };
}

export async function searchRestaurants(profile: Profile, filters: SearchFilters) {
  const { restaurants, dishes, center } = await loadCity(profile.city);
  const byId = new Map(restaurants.map((r) => [r.id, r]));
  const at = now();
  const tokens = queryTokens(filters.query ?? "");
  const cuisine = filters.cuisine?.trim().toLowerCase();
  const who = {
    diet: profile.diet,
    allergens: [...new Set([...profile.allergens, ...normalizeAllergens(filters.avoid_allergens ?? [])])],
    vegOnly: filters.veg_only,
  };

  const removed = { diet: 0, allergen: 0, allergen_unverified: 0, restaurant_closed: 0, other_filters: 0 };
  const closed = new Map<string, { restaurant_id: string; name: string; open_hours: string; reason: string }>();
  const found = new Map<string, (ReturnType<typeof describeDish> & { eta_minutes: number; over_budget: boolean })[]>();
  let textMatches = 0;

  for (const dish of dishes) {
    const restaurant = byId.get(dish.restaurantId)!;
    if (cuisine && restaurant.cuisine.toLowerCase() !== cuisine) continue;
    if (!matchesText(tokens, restaurant, dish)) continue;
    textMatches += 1;

    const verdict = judgeDish(dish, who);
    if (verdict.status !== "allowed") {
      if (verdict.code === "DIET_BLOCKED") removed.diet += 1;
      else if (verdict.code === "ALLERGEN_BLOCKED") removed.allergen += 1;
      else removed.allergen_unverified += 1;
      continue;
    }
    const state = openState(restaurant, at);
    if (!state.open) {
      removed.restaurant_closed += 1;
      closed.set(restaurant.id, {
        restaurant_id: restaurant.id,
        name: plain(restaurant.name),
        open_hours: restaurant.openHours,
        reason: state.reason!,
      });
      continue;
    }
    const eta = etaMinutes(dish.prepMinutes, travelMinutes(restaurant, center));
    if (
      (filters.max_price !== undefined && dish.price > filters.max_price) ||
      (filters.min_rating !== undefined && restaurant.rating < filters.min_rating) ||
      (filters.min_spice !== undefined && dish.spiceLevel < filters.min_spice) ||
      (filters.max_spice !== undefined && dish.spiceLevel > filters.max_spice) ||
      (filters.max_eta_minutes !== undefined && eta > filters.max_eta_minutes)
    ) {
      removed.other_filters += 1;
      continue;
    }
    const list = found.get(restaurant.id) ?? [];
    list.push({ ...describeDish(dish, verdict), eta_minutes: eta, over_budget: dish.price > profile.budget });
    found.set(restaurant.id, list);
  }

  const results = [...found].map(([id, list]) => {
    const restaurant = byId.get(id)!;
    list.sort((a, b) => Number(a.over_budget) - Number(b.over_budget) || b.rating - a.rating || a.price - b.price);
    return {
      restaurant_id: id,
      name: plain(restaurant.name),
      cuisine: restaurant.cuisine,
      rating: restaurant.rating,
      open_hours: restaurant.openHours,
      open_now: true,
      matching_dish_count: list.length,
      dishes: list.slice(0, 4),
    };
  });
  results.sort(
    (a, b) =>
      Number(a.dishes[0]!.over_budget) - Number(b.dishes[0]!.over_budget) ||
      b.rating - a.rating ||
      a.restaurant_id.localeCompare(b.restaurant_id),
  );

  return {
    city: profile.city,
    total_restaurants: results.length,
    restaurants: results.slice(0, filters.limit ?? 5),
    dishes_matching_text: textMatches,
    removed,
    closed_restaurants: [...closed.values()].slice(0, 5),
    cuisines_in_city: [...new Set(restaurants.map((r) => r.cuisine))].sort(),
  };
}

export async function findRestaurant(restaurantId: string): Promise<Restaurant> {
  const [restaurant] = await getDb()
    .select()
    .from(schema.restaurants)
    .where(eq(schema.restaurants.id, restaurantId.trim().toUpperCase()));
  if (!restaurant) throw new CommerceError("RESTAURANT_NOT_FOUND", "No restaurant has this id.");
  return restaurant;
}

export async function getMenu(profile: Profile, restaurantId: string) {
  const restaurant = await findRestaurant(restaurantId);
  const menu = await getDb()
    .select()
    .from(schema.dishes)
    .where(eq(schema.dishes.restaurantId, restaurant.id))
    .orderBy(schema.dishes.id);
  const inCity = restaurant.city === profile.city;
  const state = openState(restaurant);
  const travel = await travelFromRestaurant(restaurant);
  const problem = !inCity ? "WRONG_CITY" : state.reason;

  return {
    restaurant_id: restaurant.id,
    name: plain(restaurant.name),
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    rating: restaurant.rating,
    open_hours: restaurant.openHours,
    open_now: state.open,
    orderable: !problem,
    ...(problem ? { not_orderable_reason: problem } : {}),
    dishes: menu.map((dish) => {
      const verdict = judgeDish(dish, profile);
      return {
        ...describeDish(dish, verdict),
        eta_minutes: etaMinutes(dish.prepMinutes, travel),
        availability: verdict.status,
        orderable: !problem && verdict.status === "allowed",
        ...(verdict.status === "allowed" ? {} : { reason: verdict.reason }),
      };
    }),
  };
}

/** Every restaurant in the user's city, for browsing by hand. Closed ones are listed as closed. */
export async function listRestaurants(profile: Profile) {
  const { restaurants } = await loadCity(profile.city);
  return restaurants
    .map((r) => ({
      restaurant_id: r.id,
      name: plain(r.name),
      cuisine: r.cuisine,
      rating: r.rating,
      open_hours: r.openHours,
      open_now: openState(r).open,
    }))
    .sort((a, b) => Number(b.open_now) - Number(a.open_now) || b.rating - a.rating);
}
