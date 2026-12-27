import { requireProfile } from "@/lib/commerce/profile";
import { searchRestaurants } from "@/lib/commerce/search";
import { contracts } from "@/lib/mcp/contracts";
import { parse, requireUser, route } from "@/lib/http/api";

const NUMBERS = new Set(["max_price", "min_rating", "min_spice", "max_spice", "max_eta_minutes", "limit"]);

/** Same filters as the search_restaurants tool, as query parameters. */
export const GET = route(async (request) => {
  const userId = await requireUser(request);
  const params = new URL(request.url).searchParams;
  const input: Record<string, unknown> = {};
  for (const [key, value] of params) {
    if (key === "avoid_allergens") input[key] = value.split(",");
    else if (key === "veg_only") input[key] = value === "true";
    else input[key] = NUMBERS.has(key) ? Number(value) : value;
  }
  const filters = parse(contracts.search_restaurants.input, input);
  return Response.json(await searchRestaurants(await requireProfile(userId), filters));
});
