import { and, asc, eq, sql } from "drizzle-orm";
import { getDb, schema, type Db, type Tx } from "@/lib/db";
import { normalizeAllergens } from "./allergens";
import { openState, plain, travelFromRestaurant, type Dish, type Restaurant } from "./catalog";
import { judgeDish } from "./eligibility";
import { CommerceError, type ErrorCode } from "./errors";
import { etaMinutes } from "./geo";
import { requireProfile, type Profile } from "./profile";

export const HIGH_VALUE_LIMIT = 2000;
export const MAX_QUANTITY = 50;

type Problem = { code: ErrorCode; message: string; dish_id?: string };

export type CartState = {
  profile: Profile;
  cart: typeof schema.carts.$inferSelect;
  restaurant?: Restaurant;
  lines: { dish: Dish; quantity: number }[];
  total: number;
  etaMinutes: number;
  problems: Problem[];
  reasons: string[];
};

/** Creates the user's cart if needed and locks it, so changes and orders cannot interleave. */
export async function lockCart(tx: Tx, userId: string) {
  await tx.insert(schema.carts).values({ userId }).onConflictDoNothing();
  const [cart] = await tx.select().from(schema.carts).where(eq(schema.carts.userId, userId)).for("update");
  return cart!;
}

/** Reads the cart and re-applies every rule to it, using current prices and hours. */
export async function readCart(db: Db | Tx, userId: string): Promise<CartState> {
  const profile = await requireProfile(userId, db);
  const [stored] = await db.select().from(schema.carts).where(eq(schema.carts.userId, userId));
  const cart = stored ?? {
    userId,
    restaurantId: null,
    avoidAllergens: [],
    vegOnly: false,
    updatedAt: new Date(),
  };
  const rows = await db
    .select({ quantity: schema.cartItems.quantity, dish: schema.dishes, restaurant: schema.restaurants })
    .from(schema.cartItems)
    .innerJoin(schema.dishes, eq(schema.dishes.id, schema.cartItems.dishId))
    .innerJoin(schema.restaurants, eq(schema.restaurants.id, schema.dishes.restaurantId))
    .where(eq(schema.cartItems.userId, userId))
    .orderBy(asc(schema.cartItems.addedAt), asc(schema.dishes.id));

  const lines = rows.map(({ dish, quantity }) => ({ dish, quantity }));
  const total = lines.reduce((sum, line) => sum + line.dish.price * line.quantity, 0);
  const restaurant = rows[0]?.restaurant;
  const problems: Problem[] = [];

  if (restaurant) {
    if (restaurant.city !== profile.city) problems.push(wrongCity(restaurant, profile));
    const state = openState(restaurant);
    if (state.reason) problems.push(closedProblem(restaurant, state.reason));
    for (const { dish } of lines) {
      const verdict = judgeDish(dish, restrictions(profile, cart));
      if (verdict.status !== "allowed") {
        problems.push({ code: verdict.code, message: verdict.reason, dish_id: dish.id });
      }
    }
  }

  const reasons: string[] = [];
  if (total > HIGH_VALUE_LIMIT) reasons.push("ABOVE_2000");
  if (total > profile.budget) reasons.push("OVER_BUDGET");

  return {
    profile,
    cart,
    restaurant,
    lines,
    total,
    etaMinutes: restaurant
      ? etaMinutes(Math.max(...lines.map((l) => l.dish.prepMinutes)), await travelFromRestaurant(restaurant, db))
      : 0,
    problems,
    reasons,
  };
}

const restrictions = (profile: Profile, cart: { avoidAllergens: string[]; vegOnly: boolean }) => ({
  diet: profile.diet,
  allergens: [...new Set([...profile.allergens, ...cart.avoidAllergens])],
  vegOnly: cart.vegOnly,
});

const wrongCity = (restaurant: Restaurant, profile: Profile): Problem => ({
  code: "WRONG_CITY",
  message: `This restaurant is in ${restaurant.city} and only delivers there. Your city is ${profile.city}.`,
});

const closedProblem = (restaurant: Restaurant, reason: "RESTAURANT_CLOSED" | "OUTSIDE_HOURS"): Problem => ({
  code: reason,
  message:
    reason === "RESTAURANT_CLOSED"
      ? "This restaurant is closed and is not taking orders."
      : `This restaurant only takes orders during ${restaurant.openHours} India time.`,
});

export function describeCart(state: CartState) {
  return {
    restaurant: state.restaurant
      ? { restaurant_id: state.restaurant.id, name: plain(state.restaurant.name) }
      : null,
    items: state.lines.map(({ dish, quantity }) => ({
      dish_id: dish.id,
      name: plain(dish.name),
      quantity,
      unit_price: dish.price,
      line_total: dish.price * quantity,
      spice_level: dish.spiceLevel,
      veg_type: dish.vegType,
      labelled_allergens: dish.allergens,
    })),
    total: state.total,
    budget: state.profile.budget,
    eta_minutes: state.etaMinutes,
    avoid_allergens: state.cart.avoidAllergens,
    veg_only: state.cart.vegOnly,
    problems: state.problems,
    extra_confirmation_reasons: state.reasons,
  };
}

export async function viewCart(userId: string) {
  return describeCart(await readCart(getDb(), userId));
}

export type AddInput = {
  dish_id: string;
  quantity?: number;
  mode?: "add" | "set";
  replace_cart?: boolean;
  avoid_allergens?: string[];
  veg_only?: boolean;
};

export async function addToCart(userId: string, input: AddInput) {
  const dishId = input.dish_id.trim().toUpperCase();
  const quantity = input.quantity ?? 1;
  const mode = input.mode ?? "add";
  if (!Number.isInteger(quantity) || quantity < (mode === "set" ? 0 : 1) || quantity > MAX_QUANTITY) {
    throw new CommerceError("INVALID_INPUT", `Quantity must be a whole number up to ${MAX_QUANTITY}. Use mode "set" with 0 to remove a dish.`);
  }

  return getDb().transaction(async (tx) => {
    const profile = await requireProfile(userId, tx);
    const cart = await lockCart(tx, userId);
    const inCart = and(eq(schema.cartItems.userId, userId), eq(schema.cartItems.dishId, dishId));

    if (quantity === 0) {
      const removed = await tx.delete(schema.cartItems).where(inCart).returning();
      if (removed.length === 0) throw new CommerceError("NOT_IN_CART", "This dish is not in the cart.");
      const [left] = await tx.select().from(schema.cartItems).where(eq(schema.cartItems.userId, userId)).limit(1);
      if (!left) await clearCart(tx, userId);
      return describeCart(await readCart(tx, userId));
    }

    const [row] = await tx
      .select({ dish: schema.dishes, restaurant: schema.restaurants })
      .from(schema.dishes)
      .innerJoin(schema.restaurants, eq(schema.restaurants.id, schema.dishes.restaurantId))
      .where(eq(schema.dishes.id, dishId));
    if (!row) throw new CommerceError("DISH_NOT_FOUND", "No dish has this id.");
    const { dish, restaurant } = row;

    if (restaurant.city !== profile.city) refuse(wrongCity(restaurant, profile));
    if (!restaurant.isOpen) refuse(closedProblem(restaurant, "RESTAURANT_CLOSED"));

    const switching = cart.restaurantId !== null && cart.restaurantId !== restaurant.id;
    if (switching && !input.replace_cart) {
      throw new CommerceError(
        "CART_HAS_OTHER_RESTAURANT",
        "The cart already has dishes from another restaurant. Set replace_cart to true to start a new cart.",
        { current_restaurant_id: cart.restaurantId },
      );
    }
    if (input.replace_cart) await clearCart(tx, userId);

    // Restrictions stated for this order are remembered on the cart. They only ever accumulate.
    const kept = input.replace_cart ? { avoidAllergens: [] as string[], vegOnly: false } : cart;
    const limits = {
      avoidAllergens: [...new Set([...kept.avoidAllergens, ...normalizeAllergens(input.avoid_allergens ?? [])])].sort(),
      vegOnly: kept.vegOnly || (input.veg_only ?? false),
    };
    const verdict = judgeDish(dish, restrictions(profile, limits));
    if (verdict.status !== "allowed") {
      throw new CommerceError(verdict.code, verdict.reason, { dish_id: dish.id, dish_name: plain(dish.name) });
    }

    await tx
      .update(schema.carts)
      .set({ restaurantId: restaurant.id, ...limits, updatedAt: new Date() })
      .where(eq(schema.carts.userId, userId));
    const [saved] = await tx
      .insert(schema.cartItems)
      .values({ userId, dishId: dish.id, quantity })
      .onConflictDoUpdate({
        target: [schema.cartItems.userId, schema.cartItems.dishId],
        set: {
          quantity: mode === "set" ? quantity : sql`${schema.cartItems.quantity} + ${quantity}`,
        },
        setWhere: mode === "set" ? undefined : sql`${schema.cartItems.quantity} + ${quantity} <= ${MAX_QUANTITY}`,
      })
      .returning();
    if (!saved) throw new CommerceError("INVALID_INPUT", `A cart can hold at most ${MAX_QUANTITY} of one dish.`);
    return describeCart(await readCart(tx, userId));
  });
}

function refuse(problem: Problem): never {
  throw new CommerceError(problem.code, problem.message);
}

export async function clearCart(tx: Tx, userId: string): Promise<void> {
  await tx.delete(schema.cartItems).where(eq(schema.cartItems.userId, userId));
  await tx
    .update(schema.carts)
    .set({ restaurantId: null, avoidAllergens: [], vegOnly: false, updatedAt: new Date() })
    .where(eq(schema.carts.userId, userId));
}
