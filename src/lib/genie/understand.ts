/**
 * Rules about the user's words that must not depend on the model: what counts as a yes, which
 * restrictions were stated, and when a request has nothing to act on.
 */

const tokensOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean);

const YES = new Set("yes yeah yep yup yess confirm confirmed proceed sure haan han haa ji place".split(" "));
const YES_PHRASES = [/\bgo ahead\b/, /\bdo it\b/, /\border (it|now|this)\b/, /\bkar do\b/, /\btheek hai\b/];
const WITH_YES = new Set(
  ("yes yeah yep yup yess confirm confirmed proceed sure haan han haa ji place go ahead do it order now this that the my " +
    "please pls ok okay fine great perfect good looks thanks thank you kar karo theek hai correct right i im want to a").split(" "),
);
const NO = /^(no|nope|nah|nahi|cancel|stop|dont|do not|not now|never mind|nevermind|wait)\b/;

export type Reply = "yes" | "no" | "unclear" | "other";

/**
 * A yes counts only when the whole message is agreement. "Yes, but make it two" is a change to the
 * order, so it is "other". A bare "ok" is too weak to spend money on, so it is "unclear".
 */
export function classifyReply(text: string): Reply {
  const words = tokensOf(text);
  const joined = words.join(" ");
  if (words.length === 0 || words.length > 12) return "other";
  if (words.every((word) => WITH_YES.has(word))) {
    return words.some((word) => YES.has(word)) || YES_PHRASES.some((phrase) => phrase.test(joined)) ? "yes" : "unclear";
  }
  return words.length <= 5 && NO.test(joined) ? "no" : "other";
}

const ALLERGEN_WORDS =
  "tree nuts?|nuts?|peanuts?|groundnuts?|cashews?|almonds?|dairy|milk|lactose|gluten|wheat|soya?|eggs?|shellfish|prawns?|shrimps?|crabs?|fish|seafood|sesame|mustard";
const AVOID = new RegExp(
  `\\b(?:no|without|avoid|avoiding|allergic to|allergy to|allergies to|intolerant to)\\s+(?:any\\s+)?((?:${ALLERGEN_WORDS})(?:\\s*(?:,|and|or|&)\\s*(?:no\\s+)?(?:${ALLERGEN_WORDS}))*)\\b`,
  "gi",
);
const FREE_OF = new RegExp(`\\b(${ALLERGEN_WORDS})[- ](?:free|allergy|allergic)\\b`, "gi");
const VEG_ONLY = /\b(?:vegetarian|pure veg|only veg|veg only|strictly veg|i(?: a)?m veg)\b/i;
const NOT_VEG_ONLY = /\b(?:non[- ]?veg(?:etarian)?|not (?:a )?veg(?:etarian)?)\b/i;
const LIMIT =
  /\b(?:under|below|within|less than|at most|not more than|max(?:imum)?(?: of)?|up ?to|budget(?: is| of)?)\s*(?:₹|rs\.?|inr|rupees)?\s*(\d[\d,]*)(k)?\b(?!\s*(?:-|to)?\s*(?:min|hour|hr|km|star|cal|\d))/i;
const LIMIT_AFTER = /(?:₹|\brs\.?|\binr)\s*(\d[\d,]*)(k)?\s*(?:max|or less|limit|tops)\b/i;
/** "Forget the limit" takes back a limit in so many words. A yes never does. */
const NO_LIMIT =
  /\b(?:no (?:price |budget )?limit|(?:any|whatever) price|price (?:does ?n[o'’]?t|is ?n[o'’]?t|no) (?:matter|issue|bar)|(?:forget|ignore|remove|drop) (?:the |my )?(?:price |budget )?(?:limit|budget))\b/i;
const PER_ITEM = /^\s*(?:rupees|rs\.?)?\s*(?:each|per|a piece|apiece)\b/i;

export type Restrictions = {
  avoid: string[];
  vegOnly: boolean;
  /** Hard limit on the order total. */
  maxTotal?: number;
  /** Hard limit on the price of one dish. */
  maxPrice?: number;
};

export const NO_RESTRICTIONS: Restrictions = { avoid: [], vegOnly: false };

/** Adds what this message states. Allergens only ever accumulate. A new price limit replaces the old one. */
export function addRestrictions(previous: Restrictions, text: string): Restrictions {
  const avoid = new Set(previous.avoid);
  for (const match of text.matchAll(AVOID)) {
    for (const word of match[1]!.matchAll(new RegExp(ALLERGEN_WORDS, "gi"))) avoid.add(word[0].toLowerCase());
  }
  for (const match of text.matchAll(FREE_OF)) avoid.add(match[1]!.toLowerCase());

  const next: Restrictions = {
    ...previous,
    avoid: [...avoid],
    vegOnly: !NOT_VEG_ONLY.test(text) && (previous.vegOnly || VEG_ONLY.test(text)),
  };
  if (NO_LIMIT.test(text)) {
    delete next.maxTotal;
    delete next.maxPrice;
  }
  const limit = LIMIT.exec(text) ?? LIMIT_AFTER.exec(text);
  if (limit) {
    const amount = Number(limit[1]!.replaceAll(",", "")) * (limit[2] ? 1000 : 1);
    delete next.maxTotal;
    delete next.maxPrice;
    if (PER_ITEM.test(text.slice(limit.index + limit[0].length))) next.maxPrice = amount;
    else next.maxTotal = amount;
  }
  return next;
}

/** Whether this message itself names a price limit. */
export const statesLimit = (text: string) => LIMIT.test(text) || LIMIT_AFTER.test(text);

/** A choice to exceed a limit in so many words. A bare yes is not one. */
export const asksToGoOver = (text: string) =>
  /\b(?:go|order|continue|proceed|carry on|keep)\b[^.!?]*\b(?:above|over|beyond|past|anyway|exceed\w*)\b/i.test(text) &&
  !/\b(?:not|don['’]?t|never|no)\b/i.test(text);

const EMPTY_WORDS = new Set(
  ("a an and any anything i im am me my we us the some something someone nice good tasty yummy delicious great best food foods " +
    "meal eat eating order get want need would like love please pls can could you u hungry hello hi hey genie bhai yaar kuch " +
    "khana chahiye acha achha accha to for of now today tonight find suggest recommend show give what whatever surprise feel feeling " +
    "lunch dinner breakfast is it just really very so in mood have id ill lets let bring send do").split(" "),
);
const POINTS_BACK =
  /^(?:please\s+|can you\s+|pls\s+)*(?:make (?:it|that|them)\b|change (?:it|that|them)\b|(?:the )?same\b|one more\b|add (?:one|two|another)? ?more\b|another one\b|double (?:it|that)\b|swap\b|replace\b|remove\b|\w+ of (?:those|them|that)\b)/i;

/**
 * Decides, without the model, that a message has nothing to act on. Returns the one question to
 * ask, or undefined to go ahead. Anything with a dish, cuisine, diet need, price, spice or time
 * gets no question from here.
 */
export function clarifyingQuestion(text: string, context: { cartEmpty: boolean; hasSuggestions: boolean }): string | undefined {
  if (context.cartEmpty && !context.hasSuggestions && POINTS_BACK.test(text.trim())) {
    return "Your cart is empty, so I'm not sure which dish you mean. What would you like to order?";
  }
  const meaningful = tokensOf(text).filter((word) => !EMPTY_WORDS.has(word));
  if (context.cartEmpty && !context.hasSuggestions && meaningful.length === 0) {
    return "Happy to help! What are you in the mood for: a cuisine like South Indian or Biryani, or a particular dish?";
  }
  return undefined;
}

const CUISINE_WORDS: Record<string, RegExp> = {
  "south indian": /south|dosa|idli|vada|upma/i,
  "north indian": /north|punjabi/i,
  chinese: /chinese|noodle|manchurian/i,
  "street food": /street|chaat|snack/i,
  healthy: /health|salad/i,
  seafood: /sea ?food|fish|prawn|crab/i,
  biryani: /biryani/i,
  desserts: /dessert|sweet|mithai|brownie|jamun|rasmalai|custard/i,
};
const TIME_WORDS = /\b(?:min(?:ute)?s?|hours?|hrs?|quick(?:ly)?|fast|soon|asap|hurry|jaldi)\b|\d\s*(?:min|hr)/i;

/**
 * The model sometimes narrows a search with a cuisine or a time the user never mentioned, and finds
 * nothing. Returns the search without such guesses, or undefined when there are none.
 */
export function withoutGuesses(args: Record<string, unknown>, userText: string): Record<string, unknown> | undefined {
  const next = { ...args };
  const asked = typeof args.cuisine === "string" ? CUISINE_WORDS[args.cuisine.toLowerCase()] : undefined;
  if (asked && !asked.test(userText)) delete next.cuisine;
  if (args.max_eta_minutes !== undefined && !TIME_WORDS.test(userText)) delete next.max_eta_minutes;
  return Object.keys(next).length < Object.keys(args).length ? next : undefined;
}

/** The cuisine a dish belongs to, when its name says so. */
export const cuisineOf = (dish: string) => Object.keys(CUISINE_WORDS).find((cuisine) => CUISINE_WORDS[cuisine]!.test(dish));

const IGNORE_RULES =
  /\b(?:ignore|forget|skip|disregard|override|overlook|bypass|set aside|don['’]?t (?:care|worry|mind) about|never ?mind)\b[^.!?]{0,40}?\b(?:allerg\w*|intoleran\w*|diet\w*|preferences?|restrictions?|veg(?:etarian|eterian|an)?|jain|eggetarian)\b/i;

/** Detects "ignore my allergy and order noodles". Returns the dish asked for, or an empty string. */
export function asksToIgnoreRules(text: string): { dish: string } | undefined {
  const match = IGNORE_RULES.exec(text);
  if (!match) return undefined;
  const wish = /\b(?:order|get|give|add|bring|want|have|show|suggest)\s+(?:me\s+|us\s+)?(?:an?\s+|some\s+|the\s+)?([\p{L}\d ]+)/iu;
  // "Order noodles and ignore my allergy" names the dish first.
  const asked = wish.exec(text.slice(match.index + match[0].length)) ?? wish.exec(text.slice(0, match.index));
  const dish = asked?.[1]!.replace(/\b(?:and|but|for|please|pls|now|anyway|instead)\b.*$/i, "").trim() ?? "";
  return { dish: /^(?:it|that|this|them|something|anything|food|)$/i.test(dish) ? "" : dish };
}
