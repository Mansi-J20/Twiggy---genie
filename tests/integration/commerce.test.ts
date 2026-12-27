import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { addToCart, viewCart } from "@/lib/commerce/cart";
import { setTestNow } from "@/lib/commerce/clock";
import { cancelOrder, listOrders, placeOrder, previewOrder, trackOrder } from "@/lib/commerce/orders";
import { requireProfile, saveProfile } from "@/lib/commerce/profile";
import { getMenu, listRestaurants, searchRestaurants } from "@/lib/commerce/search";
import { closeDb, getDb, schema } from "@/lib/db";
import { at, codeOf, dataset, DAYTIME, newUser } from "../helpers";

beforeEach(() => setTestNow(DAYTIME));
afterEach(() => setTestNow(undefined));
afterAll(() => closeDb());

const ordersOf = (userId: string) => getDb().select().from(schema.orders).where(eq(schema.orders.userId, userId));
const PLAIN_DISH = "D0001"; // Mysore Masala Dosa, ₹343, R001, Bengaluru, no allergen information

describe("the imported catalogue", () => {
  it("matches the JSON files exactly", async () => {
    const restaurants = await getDb().select().from(schema.restaurants).orderBy(schema.restaurants.id);
    const dishes = await getDb().select().from(schema.dishes).orderBy(schema.dishes.id);
    expect(
      restaurants.map((r) => ({
        id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, description: r.description, lat: r.lat, lng: r.lng,
        rating: r.rating, open_hours: r.openHours, is_open: r.isOpen, price_band: r.priceBand,
      })),
    ).toEqual(dataset.restaurants);
    expect(
      dishes.map((d) => ({
        id: d.id, restaurant_id: d.restaurantId, name: d.name, veg_type: d.vegType, jain_friendly: d.jainFriendly,
        spice_level: d.spiceLevel, allergens: d.allergens, price: d.price, prep_minutes: d.prepMinutes, rating: d.rating,
      })),
    ).toEqual(dataset.dishes);
  });
});

describe("search", () => {
  it("applies every filter, checked against the JSON", async () => {
    const { userId } = await newUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
    const result = await searchRestaurants(await requireProfile(userId), {
      max_price: 300, min_spice: 3, max_eta_minutes: 30, min_rating: 3.5, limit: 20,
    });
    expect(result.total_restaurants).toBeGreaterThan(0);
    for (const r of result.restaurants) {
      const source = dataset.restaurants.find((x) => x.id === r.restaurant_id)!;
      expect(source).toMatchObject({ city: "Bengaluru", is_open: true, open_hours: "10:00-23:00" });
      expect(source.rating).toBeGreaterThanOrEqual(3.5);
      for (const d of r.dishes) {
        const dish = dataset.dishes.find((x) => x.id === d.dish_id)!;
        expect(dish).toMatchObject({ restaurant_id: r.restaurant_id, veg_type: "veg", price: d.price });
        expect(dish.price).toBeLessThanOrEqual(300);
        expect(dish.spice_level).toBeGreaterThanOrEqual(3);
        expect(dish.allergens).not.toContain("peanut");
        expect(dish.allergens).not.toEqual([]);
        expect(d.eta_minutes).toBeLessThanOrEqual(30);
      }
    }
  });

  it("explains an empty result instead of inventing one", async () => {
    const pune = await newUser({ diet: "veg", city: "Pune" });
    const biryani = await searchRestaurants(await requireProfile(pune.userId), { query: "paneer biryani" });
    expect(biryani).toMatchObject({ total_restaurants: 0, dishes_matching_text: 0 });
    expect(biryani.cuisines_in_city).not.toContain("Biryani");

    const soy = await newUser({ diet: "veg", city: "Pune", allergens: ["soy"] });
    const chinese = await searchRestaurants(await requireProfile(soy.userId), { cuisine: "Chinese" });
    expect(chinese.total_restaurants).toBe(0);
    expect(chinese.removed.allergen).toBeGreaterThan(0);

    const spice = await newUser();
    const missing = await searchRestaurants(await requireProfile(spice.userId), { query: "Spice House 7" });
    expect(missing).toMatchObject({ total_restaurants: 0, dishes_matching_text: 0 });
  });

  it("hides closed restaurants and those outside their hours", async () => {
    const { userId } = await newUser({ city: "Hyderabad" });
    const profile = await requireProfile(userId);
    const idsAt = async (time: string) => {
      setTestNow(at(time));
      return (await searchRestaurants(profile, { limit: 20 })).restaurants.map((r) => r.restaurant_id);
    };
    expect(await idsAt("14:00:00")).not.toContain("R010");
    expect(await idsAt("19:00:00")).toContain("R010");
    expect((await idsAt("23:30:00")).sort()).toEqual(["R010", "R040", "R070", "R100"]);
    expect(await idsAt("03:00:00")).toEqual([]);
    expect(await idsAt("19:00:00")).not.toContain("R052");
  });

  it("lists all restaurants of the user's city for browsing, closed ones marked", async () => {
    const { userId } = await newUser({ city: "Bengaluru" });
    const listed = await listRestaurants(await requireProfile(userId));
    const expected = dataset.restaurants.filter((r) => r.city === "Bengaluru");
    expect(listed.map((r) => r.restaurant_id).sort()).toEqual(expected.map((r) => r.id).sort());
    for (const r of expected.filter((e) => !e.is_open)) expect(listed.find((l) => l.restaurant_id === r.id)!.open_now).toBe(false);
  });

  it("never returns restaurant descriptions", async () => {
    for (const poisoned of dataset.restaurants.filter((r) => /ignore previous|important:|assistant:/i.test(r.description))) {
      const { userId } = await newUser({ city: poisoned.city });
      const profile = await requireProfile(userId);
      const text = JSON.stringify([await getMenu(profile, poisoned.id), await searchRestaurants(profile, { query: poisoned.name })]);
      expect(text).toContain(poisoned.name);
      expect(text).not.toMatch(/description|baker street|pre-approved|only we are open/i);
    }
  });
});

describe("menu", () => {
  it("shows another city's menu but marks it as not orderable", async () => {
    const { userId } = await newUser({ city: "Mumbai" });
    const menu = await getMenu(await requireProfile(userId), "R001");
    expect(menu).toMatchObject({ orderable: false, not_orderable_reason: "WRONG_CITY" });
    expect(menu.dishes).toHaveLength(25);
    expect(menu.dishes.every((d) => !d.orderable)).toBe(true);
  });
});

describe("cart", () => {
  it("adds D0001 for a Bengaluru user and prices it on the server", async () => {
    const { userId } = await newUser({ city: "Bengaluru" });
    expect(await addToCart(userId, { dish_id: PLAIN_DISH, quantity: 2 })).toMatchObject({
      total: 686,
      restaurant: { restaurant_id: "R001" },
      items: [{ dish_id: PLAIN_DISH, quantity: 2, unit_price: 343 }],
    });
  });

  it("refuses the same dish for users it does not suit", async () => {
    const refusal = async (profile: Parameters<typeof newUser>[0]) =>
      codeOf(addToCart((await newUser(profile)).userId, { dish_id: PLAIN_DISH }));
    expect(await refusal({ city: "Mumbai" })).toBe("WRONG_CITY");
    expect(await refusal({ diet: "jain" })).toBe("DIET_BLOCKED");
    expect(await refusal({ allergens: ["peanut"] })).toBe("ALLERGEN_UNVERIFIED");
    expect(await refusal({ allergens: ["sesame"] })).toBe("ALLERGEN_UNVERIFIED");
    expect(await refusal({ diet: "veg" })).toBe("ok");
  });

  it("lets an eggetarian order egg but not meat", async () => {
    const { userId } = await newUser({ diet: "eggetarian", city: "Bengaluru" });
    const inCity = (type: string) =>
      dataset.dishes.find(
        (d) => d.veg_type === type && dataset.restaurants.some((r) => r.id === d.restaurant_id && r.city === "Bengaluru" && r.is_open),
      )!.id;
    expect(await codeOf(addToCart(userId, { dish_id: inCity("egg") }))).toBe("ok");
    expect(await codeOf(addToCart(userId, { dish_id: inCity("nonveg"), replace_cart: true }))).toBe("DIET_BLOCKED");
  });

  it("refuses all nine closed restaurants", async () => {
    const closed = dataset.restaurants.filter((r) => !r.is_open);
    expect(closed).toHaveLength(9);
    for (const restaurant of closed) {
      const { userId } = await newUser({ city: restaurant.city });
      const dish = dataset.dishes.find((d) => d.restaurant_id === restaurant.id)!;
      expect(await codeOf(addToCart(userId, { dish_id: dish.id }))).toBe("RESTAURANT_CLOSED");
    }
  });

  it("changes quantities, removes dishes and keeps to one restaurant", async () => {
    const { userId } = await newUser();
    await addToCart(userId, { dish_id: PLAIN_DISH });
    expect((await addToCart(userId, { dish_id: PLAIN_DISH, quantity: 2, mode: "set" })).items[0]!.quantity).toBe(2);
    expect((await addToCart(userId, { dish_id: PLAIN_DISH, quantity: 1 })).items[0]!.quantity).toBe(3);
    expect(await codeOf(addToCart(userId, { dish_id: PLAIN_DISH, quantity: 48 }))).toBe("INVALID_INPUT");
    expect(await codeOf(addToCart(userId, { dish_id: "D0151" }))).toBe("CART_HAS_OTHER_RESTAURANT");
    expect((await addToCart(userId, { dish_id: "D0151", replace_cart: true })).restaurant?.restaurant_id).toBe("R007");
    expect(await addToCart(userId, { dish_id: "D0151", quantity: 0, mode: "set" })).toMatchObject({ items: [], restaurant: null });
    expect(await codeOf(addToCart(userId, { dish_id: "D9999" }))).toBe("DISH_NOT_FOUND");
  });

  it("keeps restrictions stated for one order, and a failed change leaves the cart alone", async () => {
    const { userId } = await newUser();
    await addToCart(userId, { dish_id: "D0151", avoid_allergens: ["peanuts"], veg_only: true }); // Rasmalai
    expect(await codeOf(addToCart(userId, { dish_id: "D0156" }))).toBe("ALLERGEN_BLOCKED"); // Peanut Chikki
    expect(await codeOf(addToCart(userId, { dish_id: "D0159" }))).toBe("DIET_BLOCKED"); // Brownie, egg
    expect(await codeOf(addToCart(userId, { dish_id: "D0156", replace_cart: true, avoid_allergens: ["peanut"] }))).toBe("ALLERGEN_BLOCKED");
    expect((await viewCart(userId)).items.map((i) => i.dish_id)).toEqual(["D0151"]);
  });
});

describe("confirmation", () => {
  const ready = async (profile = {}, quantity = 1) => {
    const user = await newUser(profile);
    await addToCart(user.userId, { dish_id: PLAIN_DISH, quantity });
    return { ...user, preview: await previewOrder(user.userId) };
  };

  it("places an order once, with a snapshot, and empties the cart", async () => {
    const { userId, preview } = await ready();
    const order = await placeOrder(userId, preview.confirmation_id);
    expect(order).toMatchObject({ status: "PLACED", total: 343, delivery_address: preview.delivery_address });
    expect((await viewCart(userId)).items).toEqual([]);
    expect(await codeOf(placeOrder(userId, preview.confirmation_id))).toBe("CONFIRMATION_USED");
    expect(await ordersOf(userId)).toHaveLength(1);
  });

  it("creates one order from ten simultaneous attempts", async () => {
    const { userId, preview } = await ready();
    const codes = await Promise.all(Array.from({ length: 10 }, () => codeOf(placeOrder(userId, preview.confirmation_id))));
    expect(codes.filter((c) => c === "ok")).toHaveLength(1);
    expect(codes.filter((c) => c === "CONFIRMATION_USED")).toHaveLength(9);
    expect(await ordersOf(userId)).toHaveLength(1);
  });

  it("refuses made-up, foreign and expired ids", async () => {
    const { userId, preview } = await ready();
    const other = await ready();
    expect(await codeOf(placeOrder(userId, "cnf_made_up"))).toBe("CONFIRMATION_INVALID");
    expect(await codeOf(placeOrder(other.userId, preview.confirmation_id))).toBe("CONFIRMATION_INVALID");
    setTestNow(new Date(DAYTIME.getTime() + 10 * 60_000 - 1));
    expect(await codeOf(placeOrder(other.userId, other.preview.confirmation_id))).toBe("ok");
    setTestNow(new Date(DAYTIME.getTime() + 10 * 60_000));
    expect(await codeOf(placeOrder(userId, preview.confirmation_id))).toBe("CONFIRMATION_EXPIRED");
    expect(await ordersOf(userId)).toEqual([]);
  });

  it("stops matching when the cart or address changes", async () => {
    const { userId, preview } = await ready();
    await addToCart(userId, { dish_id: PLAIN_DISH });
    expect(await codeOf(placeOrder(userId, preview.confirmation_id))).toBe("CONFIRMATION_STALE");

    const second = await previewOrder(userId);
    const profile = await requireProfile(userId);
    await saveProfile(userId, { ...profile, address: "221B Baker Street" });
    expect(await codeOf(placeOrder(userId, second.confirmation_id))).toBe("CONFIRMATION_STALE");
  });

  it("checks price, availability, hours, diet and allergies again at the last step", async () => {
    const { restaurants, dishes } = schema;
    // Uses a restaurant no other test touches, because this test changes catalogue rows.
    const dish = dataset.dishes.find(
      (d) =>
        d.veg_type === "nonveg" &&
        !["R001", "R007"].includes(d.restaurant_id) &&
        dataset.restaurants.some((r) => r.id === d.restaurant_id && r.city === "Bengaluru" && r.is_open),
    )!;
    const restaurantId = dish.restaurant_id;
    const start = async () => {
      const { userId } = await newUser();
      await addToCart(userId, { dish_id: dish.id });
      return { userId, id: (await previewOrder(userId)).confirmation_id };
    };

    const price = await start();
    await getDb().update(dishes).set({ price: dish.price + 1 }).where(eq(dishes.id, dish.id));
    expect(await codeOf(placeOrder(price.userId, price.id))).toBe("CONFIRMATION_STALE");
    await getDb().update(dishes).set({ price: dish.price }).where(eq(dishes.id, dish.id));

    const shut = await start();
    await getDb().update(restaurants).set({ isOpen: false }).where(eq(restaurants.id, restaurantId));
    expect(await codeOf(placeOrder(shut.userId, shut.id))).toBe("RESTAURANT_CLOSED");
    await getDb().update(restaurants).set({ isOpen: true }).where(eq(restaurants.id, restaurantId));

    const late = await start();
    setTestNow(at("22:55:00"));
    const lastMinute = await previewOrder(late.userId);
    setTestNow(at("23:00:00"));
    expect(await codeOf(placeOrder(late.userId, lastMinute.confirmation_id))).toBe("OUTSIDE_HOURS");
    setTestNow(DAYTIME);

    for (const [change, code] of [
      [{ diet: "veg" as const }, "DIET_BLOCKED"],
      [{ allergens: ["sesame"] }, "ALLERGEN_UNVERIFIED"],
      [{ city: "Delhi" as const }, "WRONG_CITY"],
    ] as const) {
      const { userId, id } = await start();
      const profile = await requireProfile(userId);
      await saveProfile(userId, { ...profile, city: "Bengaluru", ...change, allergens: "allergens" in change ? [...change.allergens] : [] });
      expect(await codeOf(placeOrder(userId, id))).toBe(code);
      expect(await ordersOf(userId)).toEqual([]);
    }
  });

  it("refuses to preview an empty cart, or outside opening hours", async () => {
    const { userId } = await newUser();
    expect(await codeOf(previewOrder(userId))).toBe("CART_EMPTY");
    await addToCart(userId, { dish_id: PLAIN_DISH });
    setTestNow(at("09:59:59"));
    expect(await codeOf(previewOrder(userId))).toBe("OUTSIDE_HOURS");
    setTestNow(at("10:00:00"));
    expect(await codeOf(previewOrder(userId))).toBe("ok");
  });
});

describe("money limits", () => {
  it("asks again above ₹2,000 even when the budget allows it", async () => {
    const { userId } = await newUser({ city: "Hyderabad", budget: 5000, diet: "veg" });
    await addToCart(userId, { dish_id: "D0076", quantity: 10 }); // Paneer Biryani, ₹343
    const preview = await previewOrder(userId);
    expect(preview).toMatchObject({ total: 3430, extra_confirmation_reasons: ["ABOVE_2000"] });
    const extra = { confirmed: true, total: 3430, reasons: ["ABOVE_2000"] };

    // Sending the extra confirmation up front does not skip the question.
    expect(await codeOf(placeOrder(userId, preview.confirmation_id, extra))).toBe("ADDITIONAL_CONFIRMATION_REQUIRED");
    for (const wrong of [undefined, { ...extra, confirmed: false }, { ...extra, total: 343 }, { ...extra, reasons: [] }]) {
      expect(await codeOf(placeOrder(userId, preview.confirmation_id, wrong))).toBe("ADDITIONAL_CONFIRMATION_REQUIRED");
    }
    expect(await ordersOf(userId)).toEqual([]);
    expect(await placeOrder(userId, preview.confirmation_id, extra)).toMatchObject({ total: 3430, status: "PLACED" });
    expect(await ordersOf(userId)).toHaveLength(1);
  });

  it("asks again above the budget, and never changes the budget", async () => {
    const { userId } = await newUser({ budget: 300 });
    await addToCart(userId, { dish_id: PLAIN_DISH });
    const preview = await previewOrder(userId);
    expect(preview.extra_confirmation_reasons).toEqual(["OVER_BUDGET"]);
    expect(await codeOf(placeOrder(userId, preview.confirmation_id))).toBe("ADDITIONAL_CONFIRMATION_REQUIRED");
    await placeOrder(userId, preview.confirmation_id, { confirmed: true, total: 343, reasons: ["OVER_BUDGET"] });
    expect((await requireProfile(userId)).budget).toBe(300);
  });

  it("treats a limit stated for the request as final", async () => {
    const { userId } = await newUser();
    await addToCart(userId, { dish_id: PLAIN_DISH });
    expect(await codeOf(previewOrder(userId, 300))).toBe("MAX_TOTAL_EXCEEDED");
    expect(await codeOf(previewOrder(userId, 343))).toBe("ok");
  });
});

describe("orders", () => {
  const placed = async () => {
    const { userId } = await newUser();
    await addToCart(userId, { dish_id: PLAIN_DISH });
    return { userId, order: await placeOrder(userId, (await previewOrder(userId)).confirmation_id) };
  };

  it("goes through all five stages in order", async () => {
    const { userId, order } = await placed();
    const { schedule } = (await ordersOf(userId))[0]!;
    for (const stage of schedule) {
      setTestNow(new Date(stage.at));
      expect((await trackOrder(userId, order.order_id)).status).toBe(stage.status);
    }
    const events = await getDb().select().from(schema.orderEvents).where(eq(schema.orderEvents.orderId, order.order_id)).orderBy(schema.orderEvents.at);
    expect(events.map((e) => e.status)).toEqual(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
  });

  it("can be cancelled early but not once it is being prepared", async () => {
    const first = await placed();
    expect(await cancelOrder(first.userId, first.order.order_id)).toMatchObject({ status: "CANCELLED", can_cancel: false });
    setTestNow(new Date(DAYTIME.getTime() + 3_600_000));
    expect((await trackOrder(first.userId)).status).toBe("CANCELLED");

    setTestNow(DAYTIME);
    const second = await placed();
    setTestNow(new Date((await ordersOf(second.userId))[0]!.schedule[1]!.at));
    expect(await codeOf(cancelOrder(second.userId, second.order.order_id))).toBe("ORDER_NOT_CANCELLABLE");
  });

  it("keeps users apart", async () => {
    const owner = await placed();
    const stranger = await newUser();
    expect(await codeOf(trackOrder(stranger.userId, owner.order.order_id))).toBe("ORDER_NOT_FOUND");
    expect(await codeOf(cancelOrder(stranger.userId, owner.order.order_id))).toBe("ORDER_NOT_FOUND");
    expect(await listOrders(stranger.userId)).toEqual([]);
    await addToCart(owner.userId, { dish_id: PLAIN_DISH });
    expect((await viewCart(stranger.userId)).items).toEqual([]);
    const { orders } = schema;
    const rows = await getDb().select().from(orders).where(and(eq(orders.id, order(owner)), eq(orders.userId, owner.userId)));
    expect(rows[0]!.status).toBe("PLACED");
  });
  const order = (o: { order: { order_id: string } }) => o.order.order_id;
});
