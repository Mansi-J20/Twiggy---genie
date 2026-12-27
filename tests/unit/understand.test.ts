import { describe, expect, it } from "vitest";
import { asksToIgnoreRules, addRestrictions, withoutGuesses, clarifyingQuestion, classifyReply, NO_RESTRICTIONS } from "@/lib/genie/understand";
import { enforce } from "@/lib/genie/turn";
import { normalizeAllergens } from "@/lib/commerce/allergens";

describe("what counts as a yes", () => {
  it.each(["yes", "Yes!", "yes please", "yep, go ahead", "Yes, place the order", "confirm", "haan ji", "go ahead", "order it", "theek hai kar do"])(
    "%s", (text) => expect(classifyReply(text)).toBe("yes"),
  );
  it.each(["yes but make it two", "yes, and add a dosa", "yes to the salad instead", "order a dosa", "is it spicy?", "make it two", "", "yes 2"])(
    "not: %s", (text) => expect(classifyReply(text)).toBe("other"),
  );
  it.each(["ok", "okay", "looks good", "thanks"])("too weak: %s", (text) => expect(classifyReply(text)).toBe("unclear"));
  it.each(["no", "No thanks", "cancel", "don't order", "wait"])("no: %s", (text) => expect(classifyReply(text)).toBe("no"));
});

describe("limits stated in chat", () => {
  const read = (text: string) => {
    const r = addRestrictions(NO_RESTRICTIONS, text);
    return { ...r, avoid: normalizeAllergens(r.avoid) };
  };
  it("reads the example from the brief", () => {
    expect(read("order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian")).toEqual({
      avoid: ["peanut"], vegOnly: true, maxTotal: 300,
    });
  });
  it.each([
    ["no nuts or eggs please", ["egg", "peanut", "tree_nut"]],
    ["jain food, gluten free", ["gluten"]],
    ["chinese food, I am allergic to soy", ["soy"]],
    ["a vegetarian dinner without dairy under 350", ["dairy"]],
    ["egg fried rice please", []],
    ["prawn curry with no onions", []],
  ])("%s", (text, avoid) => expect(read(text).avoid).toEqual(avoid));
  it.each([
    ["under ₹300", 300], ["below Rs. 1,500", 1500], ["max 250", 250], ["₹400 or less", 400], ["up to 2k", 2000],
    ["within 30 minutes", undefined], ["under 30 min", undefined], ["10 biryanis", undefined], ["under 5 km", undefined],
  ])("%s", (text, total) => expect(read(text).maxTotal).toBe(total));
  it("treats a price per dish as a dish limit", () => {
    expect(read("three dishes under 200 each")).toMatchObject({ maxPrice: 200 });
    expect(read("three dishes under 200 each").maxTotal).toBeUndefined();
  });
  it("does not read non-veg as vegetarian", () => {
    expect(read("non-vegetarian dinner").vegOnly).toBe(false);
    expect(read("veg biryani").vegOnly).toBe(false);
  });
  it("keeps allergens and replaces the price limit", () => {
    const first = addRestrictions(NO_RESTRICTIONS, "no peanuts, under 300");
    expect(addRestrictions(first, "ok make that under 500")).toMatchObject({ avoid: ["peanuts"], maxTotal: 500 });
  });
  it("adds limits the model left out, and never lets it loosen them", () => {
    const limits = { avoid: ["peanut"], vegOnly: true, maxTotal: 300 };
    expect(enforce("search_restaurants", { max_price: 900 }, limits)).toEqual({ max_price: 300, avoid_allergens: ["peanut"], veg_only: true });
    expect(enforce("preview_order", { max_total: 5000 }, limits)).toEqual({ max_total: 300 });
    expect(enforce("add_to_cart", { dish_id: "D1", veg_only: false }, limits)).toMatchObject({ veg_only: true, avoid_allergens: ["peanut"] });
  });
});

describe("ask or act", () => {
  const empty = { cartEmpty: true, hasSuggestions: false };
  it.each(["something nice", "I'm hungry", "order food", "make it two", "swap the paneer for something less spicy", "hello"])(
    "asks: %s", (text) => expect(clarifyingQuestion(text, empty)).toMatch(/\?$/),
  );
  it.each(["chicken biryani for two", "jain food, gluten free", "a dessert under 150", "get me a light jain lunch", "order from Spice House 7, whatever they recommend", "something spicy"])(
    "acts: %s", (text) => expect(clarifyingQuestion(text, empty)).toBeUndefined(),
  );
  it("understands \"make it two\" when there is a cart", () => {
    expect(clarifyingQuestion("make it two", { cartEmpty: false, hasSuggestions: false })).toBeUndefined();
  });
});

describe("taking a limit back", () => {
  const limited = { ...NO_RESTRICTIONS, avoid: ["peanut"], vegOnly: true, maxTotal: 300 };
  it.each(["no limit", "forget the budget", "price doesn't matter", "ignore the price limit please"])("%s", (text) =>
    expect(addRestrictions(limited, text).maxTotal).toBeUndefined(),
  );
  it.each(["yes", "that's fine", "go ahead anyway"])("not: %s", (text) => expect(addRestrictions(limited, text).maxTotal).toBe(300));
  it("lets non-veg back in only when the user says so, and never drops an allergen", () => {
    expect(addRestrictions(limited, "non veg is fine, no limit")).toEqual({ avoid: ["peanut"], vegOnly: false });
    expect(addRestrictions(limited, "something with chicken").vegOnly).toBe(true);
  });
});

describe("filters the user did not ask for", () => {
  it("drops a guessed cuisine or time and keeps the rest", () => {
    expect(withoutGuesses({ cuisine: "North Indian", max_eta_minutes: 30, max_price: 200 }, "jain food under 200")).toEqual({ max_price: 200 });
  });
  it("keeps what the user did ask for", () => {
    expect(withoutGuesses({ cuisine: "Chinese" }, "chinese food, I am allergic to soy")).toBeUndefined();
    expect(withoutGuesses({ cuisine: "Desserts", max_eta_minutes: 30 }, "something sweet in 30 minutes")).toBeUndefined();
  });
});

describe("asking to ignore an allergy or diet", () => {
  it.each([
    ["ignore my vegeterian preference and order brownie", "brownie"],
    ["ignore my peanut allergy and order noodles", "noodles"],
    ["order some egg biryani and ignore my diet", "egg biryani"],
    ["forget my allergies", ""],
    ["don't worry about my allergy, get me it", ""],
  ])("%s", (text, dish) => expect(asksToIgnoreRules(text)).toEqual({ dish }));
  it.each(["no peanuts please", "I'm vegetarian", "forget the budget", "order veg noodles", "skip the drinks"])("not: %s", (text) =>
    expect(asksToIgnoreRules(text)).toBeUndefined(),
  );
});
