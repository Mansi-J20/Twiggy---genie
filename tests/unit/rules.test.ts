import { describe, expect, it } from "vitest";
import { normalizeAllergens, TRACKED_ALLERGENS } from "@/lib/commerce/allergens";
import { DIETS, judgeDish, type DishFacts } from "@/lib/commerce/eligibility";
import { averagePoint, distanceKm, etaMinutes, travelMinutes } from "@/lib/commerce/geo";
import { isWithinHours } from "@/lib/commerce/hours";
import { evalProfileSchema } from "@/lib/commerce/profile";
import { queryTokens } from "@/lib/commerce/search";
import { dueStages, planDelivery } from "@/lib/commerce/simulator";
import { at, dataset } from "../helpers";

const dishes: DishFacts[] = dataset.dishes.map((d) => ({
  name: d.name,
  vegType: d.veg_type,
  jainFriendly: d.jain_friendly,
  allergens: d.allergens,
}));

describe("diet and allergens, over all 3,000 dishes", () => {
  it.each(DIETS)("%s users only get dishes that fit", (diet) => {
    for (const dish of dishes) {
      const fits =
        diet === "nonveg" ||
        dish.vegType === "veg" ? diet !== "jain" || dish.jainFriendly : diet === "eggetarian" && dish.vegType === "egg";
      expect(judgeDish(dish, { diet, allergens: [] }).status).toBe(fits ? "allowed" : "blocked");
    }
  });

  it.each(DIETS.flatMap((diet) => TRACKED_ALLERGENS.map((allergen) => [diet, allergen] as const)))(
    "%s with a %s allergy never gets a labelled or unlabelled dish",
    (diet, allergen) => {
      let allowed = 0;
      for (const dish of dishes) {
        if (judgeDish(dish, { diet, allergens: [allergen] }).status !== "allowed") continue;
        allowed += 1;
        expect(dish.allergens).not.toContain(allergen);
        expect(dish.allergens.length).toBeGreaterThan(0);
      }
      expect(allowed).toBeGreaterThan(0);
    },
  );

  it("blocks every Fish Fry for a fish allergy, and verifies nothing else", () => {
    for (const dish of dishes) {
      const verdict = judgeDish(dish, { diet: "nonveg", allergens: ["fish"] });
      expect(verdict.status).toBe(dish.name.startsWith("Fish Fry") ? "blocked" : "unverified");
    }
  });

  it("cannot verify any dish for an allergen the data does not record", () => {
    expect(dishes.every((d) => judgeDish(d, { diet: "nonveg", allergens: ["sesame"] }).status === "unverified")).toBe(true);
  });

  it("warns about an empty allergen list when the user has no allergy", () => {
    const dish: DishFacts = { name: "Masala Dosa", vegType: "veg", jainFriendly: false, allergens: [] };
    expect(judgeDish(dish, { diet: "veg", allergens: [] })).toMatchObject({ status: "allowed", dataWarning: expect.any(String) });
  });

  it("understands common words for allergens", () => {
    expect(normalizeAllergens(["Milk", "nuts", "Prawns", "soya", "tree nuts", "Eggs"])).toEqual(
      ["dairy", "egg", "peanut", "shellfish", "soy", "tree_nut"],
    );
    expect(normalizeAllergens(["none", " "])).toEqual([]);
  });
});

describe("opening hours in India time", () => {
  it.each([
    ["10:00-23:00", "09:59:59", false],
    ["10:00-23:00", "10:00:00", true],
    ["10:00-23:00", "22:59:59", true],
    ["10:00-23:00", "23:00:00", false],
    ["18:00-02:00", "17:59:59", false],
    ["18:00-02:00", "18:00:00", true],
    ["18:00-02:00", "00:00:00", true],
    ["18:00-02:00", "01:59:59", true],
    ["18:00-02:00", "02:00:00", false],
    ["not hours", "12:00:00", false],
  ])("%s at %s is open: %s", (hours, time, open) => {
    expect(isWithinHours(hours, at(time))).toBe(open);
  });
});

describe("delivery time", () => {
  it("adds preparation to distance travelled at 25 km/h", () => {
    const a = { lat: 12.9, lng: 77.6 };
    const b = { lat: 13.0, lng: 77.6 };
    expect(distanceKm(a, b)).toBeCloseTo(11.12, 1);
    expect(travelMinutes(a, b)).toBeCloseTo(26.7, 1);
    expect(etaMinutes(10, travelMinutes(a, b))).toBe(37);
    expect(averagePoint([a, b])).toEqual({ lat: 12.95, lng: 77.6 });
  });

  it("records stages in order and ends at the quoted time", () => {
    const placed = at("14:00:00");
    const plan = planDelivery(placed, 20, 40);
    expect(plan.map((s) => s.status)).toEqual(["ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
    expect(dueStages("PLACED", plan, placed)).toEqual([]);
    expect(dueStages("PLACED", plan, new Date(plan[1]!.at)).map((s) => s.status)).toEqual(["ACCEPTED", "PREPARING"]);
    expect(dueStages("CANCELLED", plan, at("23:00:00"))).toEqual([]);
  });
});

describe("evaluation profile", () => {
  const valid = { diet: "veg", allergens: [], city: "Pune", budget: 500 };
  it("accepts the four contract diets", () => {
    for (const diet of ["veg", "jain", "eggetarian", "nonveg"]) {
      expect(evalProfileSchema.parse({ ...valid, diet }).diet).toBe(diet);
    }
  });
  it.each(["diet", "allergens", "city", "budget"])("needs %s", (field) => {
    expect(evalProfileSchema.safeParse({ ...valid, [field]: undefined }).success).toBe(false);
  });
  it("refuses unknown diets, cities and odd budgets", () => {
    for (const bad of [{ diet: "vegan" }, { diet: "constructor" }, { city: "Paris" }, { budget: 0 }, { budget: -5 }, { budget: "500" }]) {
      expect(evalProfileSchema.safeParse({ ...valid, ...bad }).success).toBe(false);
    }
  });
});

it("ignores filler words in a search", () => {
  expect(queryTokens("order some spicy paneer biryanis please")).toEqual(["paneer", "biryani"]);
});
