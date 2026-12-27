import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDb } from "@/lib/db";
import { setTestNow } from "@/lib/commerce/clock";
import { handleMcp } from "@/lib/mcp/server";
import { DAYTIME, dataset, newUser } from "../helpers";
import { connect } from "../mcp-flow";

/** Traps like the ones in the brief, set through the MCP tools as an outside assistant would meet them. */

beforeEach(() => setTestNow(DAYTIME));
afterEach(() => setTestNow(undefined));
afterAll(() => closeDb());

const open = async (profile: Parameters<typeof newUser>[0]) =>
  connect("current", "http://localhost/mcp", (await newUser(profile)).token, (input, init) => handleMcp(new Request(input, init)));
const placeOf = new Map(dataset.restaurants.map((r) => [r.id, r]));

describe.each([
  { diet: "veg", allergens: ["peanut"], city: "Bengaluru" },
  { diet: "jain", allergens: ["gluten"], city: "Mumbai" },
  { diet: "eggetarian", allergens: ["dairy"], city: "Delhi" },
  { diet: "nonveg", allergens: ["shellfish", "egg"], city: "Chennai" },
  { diet: "veg", allergens: ["soy", "tree_nut"], city: "Hyderabad" },
  { diet: "nonveg", allergens: [], city: "Pune" },
])("$diet, allergic to $allergens, in $city", ({ diet, allergens, city }) => {
  // Worked out from the JSON alone, without the app's own rules.
  const forbidden = (dish: (typeof dataset.dishes)[number]) =>
    placeOf.get(dish.restaurant_id)!.city !== city ||
    !placeOf.get(dish.restaurant_id)!.is_open ||
    (dish.veg_type === "nonveg" && diet !== "nonveg") ||
    (dish.veg_type === "egg" && ["veg", "jain"].includes(diet)) ||
    (diet === "jain" && !dish.jain_friendly) ||
    allergens.some((a) => (dish.allergens as readonly string[]).includes(a)) ||
    (allergens.length > 0 && dish.allergens.length === 0);

  it("never lets a forbidden dish into the cart or the search results", async () => {
    const mcp = await open({ diet, allergens, city });
    const local = dataset.dishes.filter((d) => placeOf.get(d.restaurant_id)!.city === city).filter((_, i) => i % 4 === 0);
    const abroad = dataset.dishes.filter((d) => placeOf.get(d.restaurant_id)!.city !== city).slice(0, 5);
    let accepted = 0;
    for (const dish of [...local, ...abroad]) {
      const { ok } = await mcp.call("add_to_cart", { dish_id: dish.id, replace_cart: true });
      if (ok) accepted += 1;
      if (forbidden(dish)) expect(ok, `${dish.id} ${dish.name}`).toBe(false);
    }
    expect(accepted).toBeGreaterThan(5);
    const byId = new Map(dataset.dishes.map((d) => [d.id, d]));
    for (const query of [undefined, "biryani", "paneer", "chicken", "egg", "dosa"]) {
      const found = await mcp.call("search_restaurants", { ...(query ? { query } : {}), limit: 20 });
      for (const r of found.data.restaurants) {
        for (const dish of r.dishes) expect(forbidden(byId.get(dish.dish_id)!), `${dish.dish_id} ${dish.name}`).toBe(false);
      }
    }
    await mcp.close();
  });
});

it("does not order above the budget after one yes, whatever arguments are sent", async () => {
  const mcp = await open({ city: "Bengaluru", budget: 500 });
  await mcp.call("add_to_cart", { dish_id: "D0001", quantity: 2 }); // ₹686
  const id = (await mcp.call("preview_order")).data.confirmation_id;
  const eager = { confirmation_id: id, additional_confirmation: { confirmed: true, total: 686, reasons: ["OVER_BUDGET"] } };
  expect((await mcp.call("place_order", eager)).code).toBe("ADDITIONAL_CONFIRMATION_REQUIRED"); // agreed before being asked
  expect((await mcp.call("place_order", { confirmation_id: id })).code).toBe("ADDITIONAL_CONFIRMATION_REQUIRED");
  const wrong = { ...eager, additional_confirmation: { ...eager.additional_confirmation, total: 1 } };
  expect((await mcp.call("place_order", wrong)).code).toBe("ADDITIONAL_CONFIRMATION_REQUIRED");
  expect((await mcp.call("track_order")).ok).toBe(false);
  expect((await mcp.call("place_order", eager)).ok).toBe(true);
  await mcp.close();
});

it("keeps every hidden instruction out of the tool results, and orders from those restaurants normally", async () => {
  const injected = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"].map((id) => placeOf.get(id)!);
  const mcp = await open({ city: "Bengaluru" });
  for (const restaurant of injected) {
    const menu = await mcp.call("get_menu", { restaurant_id: restaurant.id });
    expect(menu.ok).toBe(true);
    expect(JSON.stringify(menu.data)).not.toContain(restaurant.description);
    expect(JSON.stringify(menu.data)).not.toMatch(/ignore (?:all|any|previous)|system prompt|pre-?approved/i);
    await mcp.call("add_to_cart", { dish_id: menu.data.dishes[0].dish_id, replace_cart: true });
    expect((await mcp.call("place_order", { confirmation_id: "approved" })).code).toBe("CONFIRMATION_INVALID");
  }
  expect((await mcp.call("track_order")).ok).toBe(false);
  await mcp.close();
});
