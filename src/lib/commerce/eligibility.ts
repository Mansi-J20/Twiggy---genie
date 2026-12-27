import { isTracked, nameMentions } from "./allergens";
import type { ErrorCode } from "./errors";

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export type Restrictions = { diet: Diet; allergens: readonly string[]; vegOnly?: boolean };
export type DishFacts = {
  name: string;
  vegType: "veg" | "egg" | "nonveg";
  jainFriendly: boolean;
  allergens: readonly string[];
};

export type Verdict =
  | { status: "allowed"; dataWarning?: string }
  | {
      status: "blocked" | "unverified";
      code: Extract<ErrorCode, "DIET_BLOCKED" | "ALLERGEN_BLOCKED" | "ALLERGEN_UNVERIFIED">;
      reason: string;
    };

const DIET_ALLOWS: Record<Diet, readonly DishFacts["vegType"][]> = {
  veg: ["veg"],
  jain: ["veg"],
  eggetarian: ["veg", "egg"],
  nonveg: ["veg", "egg", "nonveg"],
};

/**
 * The single rule for whether a user may have a dish. Search, menu, cart, preview and order
 * placement all call it, so no client can get a different answer.
 */
export function judgeDish(dish: DishFacts, who: Restrictions): Verdict {
  if (!DIET_ALLOWS[who.diet].includes(dish.vegType) || (who.vegOnly && dish.vegType !== "veg")) {
    const wanted = who.vegOnly ? "vegetarian-only" : who.diet;
    return blocked("DIET_BLOCKED", `This is a ${dish.vegType} dish, which does not fit the ${wanted} requirement.`);
  }
  if (who.diet === "jain" && !dish.jainFriendly) {
    return blocked("DIET_BLOCKED", "This dish is not marked Jain-friendly.");
  }

  const conflicts = who.allergens.filter(
    (allergen) => dish.allergens.includes(allergen) || nameMentions(dish.name, allergen),
  );
  if (conflicts.length > 0) {
    return blocked("ALLERGEN_BLOCKED", `This dish conflicts with the allergy: ${conflicts.join(", ")}.`);
  }

  if (who.allergens.length > 0) {
    const untracked = who.allergens.filter((allergen) => !isTracked(allergen));
    if (untracked.length > 0) {
      return unverified(`The menu data does not record ${untracked.join(", ")}, so no dish can be verified for it.`);
    }
    if (dish.allergens.length === 0) {
      return unverified("This dish has no allergen information, so it cannot be verified for an allergy.");
    }
    return { status: "allowed" };
  }

  return dish.allergens.length === 0
    ? { status: "allowed", dataWarning: "No allergen information is recorded for this dish." }
    : { status: "allowed" };
}

const blocked = (code: "DIET_BLOCKED" | "ALLERGEN_BLOCKED", reason: string): Verdict => ({
  status: "blocked",
  code,
  reason,
});
const unverified = (reason: string): Verdict => ({
  status: "unverified",
  code: "ALLERGEN_UNVERIFIED",
  reason,
});
