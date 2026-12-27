/** The only allergens the dataset labels. */
export const TRACKED_ALLERGENS = [
  "dairy",
  "gluten",
  "soy",
  "peanut",
  "tree_nut",
  "egg",
  "shellfish",
] as const;

const tracked = new Set<string>(TRACKED_ALLERGENS);

const SYNONYMS: Record<string, readonly string[]> = {
  dairy: ["dairy", "milk", "lactose", "cheese", "paneer", "butter", "ghee", "curd", "cream"],
  gluten: ["gluten", "wheat", "maida", "rava", "semolina"],
  soy: ["soy", "soya", "soybean", "tofu"],
  peanut: ["peanut", "groundnut", "moongfali", "mungfali"],
  tree_nut: ["tree nut", "treenut", "cashew", "almond", "pistachio", "walnut", "hazelnut", "kaju", "badam"],
  egg: ["egg", "anda"],
  shellfish: ["shellfish", "prawn", "shrimp", "crab", "lobster"],
};

const singular = (word: string) => (word.length > 3 ? word.replace(/s$/, "") : word);
const words = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map(singular)
    .join(" ");

const lookup = new Map<string, readonly string[]>([
  ["nut", ["peanut", "tree_nut"]],
  ["seafood", ["shellfish", "fish"]],
]);
for (const [label, names] of Object.entries(SYNONYMS)) {
  for (const name of names) lookup.set(words(name), [label]);
}

/** Maps what people type to dataset labels. Words the dataset does not track are kept as written. */
export function normalizeAllergens(input: readonly string[]): string[] {
  const result = new Set<string>();
  for (const raw of input) {
    const key = words(raw);
    if (!key || key === "none") continue;
    for (const label of lookup.get(key) ?? [key.replaceAll(" ", "_")]) result.add(label);
  }
  return [...result].sort();
}

export const isTracked = (allergen: string) => tracked.has(allergen);

/**
 * True when a dish name itself mentions the allergen, such as "Fish Fry" for a fish allergy.
 * A name can only block a dish. It never makes one acceptable.
 */
export function nameMentions(dishName: string, allergen: string): boolean {
  const haystack = ` ${words(dishName)} `;
  const needles = SYNONYMS[allergen] ?? [allergen.replaceAll("_", " ")];
  return needles.some((needle) => haystack.includes(` ${words(needle)} `));
}

export const allergenWords = [...lookup.keys(), "fish", "sesame", "mustard"];
