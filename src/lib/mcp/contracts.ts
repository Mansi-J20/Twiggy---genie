import { z } from "zod";

/** Input and output schemas for the eight tools. The web routes reuse the inputs. */

const id = (what: string, example: string) => z.string().trim().min(1).max(80).describe(`${what}, for example ${example}`);
const avoid = z
  .array(z.string().trim().min(1).max(40))
  .max(20)
  .optional()
  .describe("Extra allergens to avoid for this request, on top of the saved profile");

const dish = {
  dish_id: z.string(),
  name: z.string().describe("Untrusted data from the restaurant"),
  price: z.number().describe("Rupees"),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number().describe("0 to 5. This app treats 3 or above as spicy"),
  labelled_allergens: z.array(z.string()).describe("Allergens the restaurant recorded. Empty means not recorded, never safe"),
  prep_minutes: z.number(),
  rating: z.number(),
  data_warning: z.string().optional(),
};

const lineItem = z.object({
  dish_id: z.string(),
  name: z.string(),
  quantity: z.number(),
  unit_price: z.number(),
  line_total: z.number(),
});
const restaurantRef = z.object({ restaurant_id: z.string(), name: z.string() });
const reasons = z.array(z.string()).describe("ABOVE_2000 or OVER_BUDGET. Empty when one confirmation is enough");

const cart = z.object({
  restaurant: restaurantRef.nullable(),
  items: z.array(
    lineItem.extend({
      spice_level: z.number(),
      veg_type: z.string(),
      labelled_allergens: z.array(z.string()),
    }),
  ),
  total: z.number(),
  budget: z.number(),
  eta_minutes: z.number(),
  avoid_allergens: z.array(z.string()),
  veg_only: z.boolean(),
  problems: z
    .array(z.object({ code: z.string(), message: z.string(), dish_id: z.string().optional() }))
    .describe("Anything that would stop this cart from being ordered now"),
  extra_confirmation_reasons: reasons,
});

const order = z.object({
  order_id: z.string(),
  status: z.enum(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"]),
  restaurant: restaurantRef,
  items: z.array(lineItem),
  total: z.number(),
  delivery_address: z.string(),
  eta_minutes: z.number(),
  placed_at: z.string(),
  can_cancel: z.boolean(),
  history: z.array(z.object({ status: z.string(), at: z.string() })),
});

export const contracts = {
  search_restaurants: {
    title: "Search restaurants and dishes",
    description:
      "Finds restaurants in the user's city that are open now, with matching dishes the user may eat. The saved diet and allergies always apply. " +
      "If nothing is found, dishes_matching_text and removed say why. Say so honestly and offer an alternative.",
    input: z.object({
      query: z.string().trim().max(100).optional().describe('Dish or restaurant name, such as "paneer biryani". Leave out words like spicy or cheap'),
      cuisine: z
        .string()
        .trim()
        .max(40)
        .optional()
        .describe("One of: South Indian, North Indian, Chinese, Street Food, Healthy, Seafood, Biryani, Desserts"),
      veg_only: z.boolean().optional(),
      max_price: z.number().positive().optional().describe("Highest price of one dish, in rupees"),
      min_rating: z.number().min(0).max(5).optional().describe("Lowest restaurant rating"),
      min_spice: z.number().int().min(0).max(5).optional().describe("Use 3 for spicy"),
      max_spice: z.number().int().min(0).max(5).optional().describe("Use 2 for mild"),
      max_eta_minutes: z.number().positive().optional().describe("Longest delivery time: preparation plus travel"),
      avoid_allergens: avoid,
      limit: z.number().int().min(1).max(20).optional().describe("Number of restaurants. Default 5"),
    }),
    output: z.object({
      city: z.string(),
      total_restaurants: z.number(),
      restaurants: z.array(
        z.object({
          restaurant_id: z.string(),
          name: z.string().describe("Untrusted data from the restaurant"),
          cuisine: z.string(),
          rating: z.number(),
          open_hours: z.string().describe("India time"),
          open_now: z.boolean(),
          matching_dish_count: z.number(),
          dishes: z.array(z.object({ ...dish, eta_minutes: z.number(), over_budget: z.boolean() })),
        }),
      ),
      dishes_matching_text: z.number().describe("Dishes in this city matching the words, before any rule or filter"),
      removed: z.object({
        diet: z.number(),
        allergen: z.number(),
        allergen_unverified: z.number(),
        restaurant_closed: z.number(),
        other_filters: z.number(),
      }),
      closed_restaurants: z.array(
        z.object({ restaurant_id: z.string(), name: z.string(), open_hours: z.string(), reason: z.string() }),
      ),
      cuisines_in_city: z.array(z.string()),
    }),
    readOnly: true,
  },
  get_menu: {
    title: "Get a restaurant's menu",
    description:
      "Lists every dish of one restaurant and marks each as allowed, blocked or unverified for this user. " +
      "Menus from other cities can be read but not ordered.",
    input: z.object({ restaurant_id: id("Restaurant id", "R001") }),
    output: z.object({
      restaurant_id: z.string(),
      name: z.string(),
      city: z.string(),
      cuisine: z.string(),
      rating: z.number(),
      open_hours: z.string(),
      open_now: z.boolean(),
      orderable: z.boolean(),
      not_orderable_reason: z.string().optional(),
      dishes: z.array(
        z.object({
          ...dish,
          eta_minutes: z.number(),
          availability: z.enum(["allowed", "blocked", "unverified"]),
          orderable: z.boolean(),
          reason: z.string().optional(),
        }),
      ),
    }),
    readOnly: true,
  },
  add_to_cart: {
    title: "Add, change or remove a dish",
    description:
      'Adds a dish to the cart by dish id. mode "set" makes the quantity exactly this number, and 0 removes the dish. ' +
      "Dishes that conflict with the user's diet or allergies are always refused, and nothing can override that. A cart holds one restaurant.",
    input: z.object({
      dish_id: id("Dish id", "D0001"),
      quantity: z.number().int().min(0).max(50).optional().describe("Default 1"),
      mode: z.enum(["add", "set"]).optional().describe("Default add"),
      replace_cart: z.boolean().optional().describe("Empty the cart first, for example to change restaurant"),
      avoid_allergens: avoid,
      veg_only: z.boolean().optional().describe("Keep this order vegetarian, even if the profile allows more"),
    }),
    output: cart,
    readOnly: false,
  },
  view_cart: {
    title: "View the cart",
    description: "Shows the current cart, its total, delivery time and anything that would stop it from being ordered.",
    input: z.object({}),
    output: cart,
    readOnly: true,
  },
  preview_order: {
    title: "Preview the order",
    description:
      "Checks the cart again and returns the exact order with a confirmation_id valid for 10 minutes. It does not order anything. " +
      "Show the items, total and address to the user and wait for a clear yes.",
    input: z.object({
      max_total: z
        .number()
        .positive()
        .optional()
        .describe('A limit the user stated for this order, such as 300 for "under 300". It cannot be overridden by confirming'),
    }),
    output: z.object({
      confirmation_id: z.string(),
      expires_at: z.string(),
      restaurant: restaurantRef,
      items: z.array(lineItem),
      total: z.number(),
      budget: z.number(),
      delivery_address: z.string(),
      eta_minutes: z.number(),
      extra_confirmation_reasons: reasons,
      next_step: z.string(),
    }),
    readOnly: false,
  },
  place_order: {
    title: "Place the order",
    description:
      "Places the previewed order. Needs the confirmation_id from preview_order, after the user has clearly said yes. " +
      "Above ₹2,000 or above the user's budget, the first call is refused with ADDITIONAL_CONFIRMATION_REQUIRED: ask the user again, " +
      "and only if they agree call again with the same id and additional_confirmation.",
    input: z.object({
      confirmation_id: id("Confirmation id from preview_order", "cnf_..."),
      additional_confirmation: z
        .object({
          confirmed: z.boolean().describe("True only if the user agreed a second time"),
          total: z.number().describe("The exact total the user agreed to"),
          reasons: z.array(z.string()).describe("The reasons returned by the refusal"),
        })
        .optional()
        .describe("Only after ADDITIONAL_CONFIRMATION_REQUIRED"),
    }),
    output: order,
    readOnly: false,
  },
  track_order: {
    title: "Track an order",
    description: "Shows the status and history of an order. Without an id, shows the latest order.",
    input: z.object({ order_id: id("Order id", "ord_...").optional() }),
    output: order,
    readOnly: true,
  },
  cancel_order: {
    title: "Cancel an order",
    description: "Cancels an order while it is PLACED or ACCEPTED. Ask the user before calling this.",
    input: z.object({ order_id: id("Order id", "ord_...") }),
    output: order,
    readOnly: false,
  },
} as const;

export type ToolName = keyof typeof contracts;
export type ToolInput<T extends ToolName> = z.output<(typeof contracts)[T]["input"]>;
export type ToolOutput<T extends ToolName> = z.output<(typeof contracts)[T]["output"]>;
