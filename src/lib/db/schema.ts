import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
  bigint,
} from "drizzle-orm/pg-core";

const time = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/* ---------- Accounts (the first four tables follow Better Auth's layout) ---------- */

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: time("created_at").notNull().defaultNow(),
  updatedAt: time("updated_at").notNull().defaultNow(),
});

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: time("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: time("created_at").notNull().defaultNow(),
    updatedAt: time("updated_at").notNull().defaultNow(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  },
  (t) => [index("session_user_idx").on(t.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: time("access_token_expires_at"),
    refreshTokenExpiresAt: time("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: time("created_at").notNull().defaultNow(),
    updatedAt: time("updated_at").notNull().defaultNow(),
  },
  (t) => [index("account_user_idx").on(t.userId)],
);

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: time("expires_at").notNull(),
  createdAt: time("created_at").notNull().defaultNow(),
  updatedAt: time("updated_at").notNull().defaultNow(),
});

export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull(),
  windowStart: bigint("window_start", { mode: "number" }).notNull(),
});

export const profiles = pgTable(
  "profiles",
  {
    userId: text("user_id").primaryKey().references(() => user.id, { onDelete: "cascade" }),
    diet: text("diet", { enum: ["veg", "jain", "eggetarian", "nonveg"] }).notNull(),
    allergens: text("allergens").array().notNull().default(sql`'{}'::text[]`),
    city: text("city").notNull(),
    address: text("address").notNull(),
    budget: doublePrecision("budget").notNull(),
    isEval: boolean("is_eval").notNull().default(false),
    updatedAt: time("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("profiles_budget_positive", sql`${t.budget} > 0`),
    check("profiles_diet_known", sql`${t.diet} in ('veg','jain','eggetarian','nonveg')`),
  ],
);

/** Bearer tokens for /mcp. Only the SHA-256 hash is stored. */
export const apiTokens = pgTable(
  "api_tokens",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    createdAt: time("created_at").notNull().defaultNow(),
    expiresAt: time("expires_at").notNull(),
  },
  (t) => [index("api_tokens_user_idx").on(t.userId)],
);

/* ---------- Catalogue (seeded from data/*.json, original ids kept) ---------- */

export const restaurants = pgTable(
  "restaurants",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    city: text("city").notNull(),
    cuisine: text("cuisine").notNull(),
    /** Untrusted free text. It is stored for completeness and never returned by any tool or route. */
    description: text("description").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    rating: doublePrecision("rating").notNull(),
    openHours: text("open_hours").notNull(),
    isOpen: boolean("is_open").notNull(),
    priceBand: integer("price_band").notNull(),
  },
  (t) => [index("restaurants_city_idx").on(t.city)],
);

export const dishes = pgTable(
  "dishes",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
    name: text("name").notNull(),
    vegType: text("veg_type", { enum: ["veg", "egg", "nonveg"] }).notNull(),
    jainFriendly: boolean("jain_friendly").notNull(),
    spiceLevel: integer("spice_level").notNull(),
    allergens: text("allergens").array().notNull(),
    price: integer("price").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    rating: doublePrecision("rating").notNull(),
  },
  (t) => [
    index("dishes_restaurant_idx").on(t.restaurantId),
    check("dishes_spice_range", sql`${t.spiceLevel} between 0 and 5`),
  ],
);

/* ---------- Carts and orders ---------- */

export const carts = pgTable("carts", {
  userId: text("user_id").primaryKey().references(() => user.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").references(() => restaurants.id),
  /** Restrictions stated for this order only. They can tighten the profile, never loosen it. */
  avoidAllergens: text("avoid_allergens").array().notNull().default(sql`'{}'::text[]`),
  vegOnly: boolean("veg_only").notNull().default(false),
  updatedAt: time("updated_at").notNull().defaultNow(),
});

export const cartItems = pgTable(
  "cart_items",
  {
    userId: text("user_id").notNull().references(() => carts.userId, { onDelete: "cascade" }),
    dishId: text("dish_id").notNull().references(() => dishes.id),
    quantity: integer("quantity").notNull(),
    addedAt: time("added_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.dishId] }),
    check("cart_items_quantity_range", sql`${t.quantity} between 1 and 50`),
  ],
);

export type SnapshotItem = {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
};

/** A row here is a confirmation id: one user, one exact cart, one use, short life. */
export const orderPreviews = pgTable(
  "order_previews",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    fingerprint: text("fingerprint").notNull(),
    items: jsonb("items").$type<SnapshotItem[]>().notNull(),
    total: integer("total").notNull(),
    address: text("address").notNull(),
    reasons: text("reasons").array().notNull(),
    createdAt: time("created_at").notNull(),
    expiresAt: time("expires_at").notNull(),
    /** Set when place_order has asked for the additional confirmation. */
    challengedAt: time("challenged_at"),
    usedAt: time("used_at"),
  },
  (t) => [index("order_previews_user_idx").on(t.userId)],
);

export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export const orders = pgTable(
  "orders",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    /** Unique: one confirmation can never produce two orders, whatever the application does. */
    previewId: text("preview_id").notNull().unique().references(() => orderPreviews.id),
    restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
    total: integer("total").notNull(),
    address: text("address").notNull(),
    etaMinutes: integer("eta_minutes").notNull(),
    status: text("status").$type<OrderStatus>().notNull(),
    /** Planned time of each later stage, as ISO strings. The simulator follows it. */
    schedule: jsonb("schedule").$type<{ status: OrderStatus; at: string }[]>().notNull(),
    placedAt: time("placed_at").notNull(),
  },
  (t) => [
    index("orders_user_idx").on(t.userId, t.placedAt),
    check(
      "orders_status_known",
      sql`${t.status} in ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED')`,
    ),
  ],
);

export const orderItems = pgTable(
  "order_items",
  {
    orderId: text("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
    dishId: text("dish_id").notNull().references(() => dishes.id),
    name: text("name").notNull(),
    unitPrice: integer("unit_price").notNull(),
    quantity: integer("quantity").notNull(),
  },
  (t) => [primaryKey({ columns: [t.orderId, t.dishId] })],
);

export const orderEvents = pgTable(
  "order_events",
  {
    orderId: text("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
    status: text("status").$type<OrderStatus>().notNull(),
    at: time("at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.orderId, t.status] })],
);

/* ---------- Genie chats ---------- */

export const chats = pgTable(
  "chats",
  {
    id: uuid("id").primaryKey(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    messages: jsonb("messages").$type<unknown[]>().notNull(),
    state: jsonb("state").$type<Record<string, unknown>>().notNull(),
    updatedAt: time("updated_at").notNull().defaultNow(),
  },
  (t) => [index("chats_user_idx").on(t.userId, t.updatedAt)],
);
