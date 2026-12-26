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
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/* ───────────── identity ───────────── */

export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    /** web = signed up in the app, demo = seeded test login, eval = minted by POST /api/eval/token */
    kind: text("kind").notNull().default("web"),
    email: text("email").unique(),
    passwordHash: text("password_hash"),
    name: text("name").notNull().default("Guest"),
    diet: text("diet").notNull().default("nonveg"),
    allergens: text("allergens").array().notNull().default(sql`'{}'::text[]`),
    otherAllergens: text("other_allergens").array().notNull().default(sql`'{}'::text[]`),
    city: text("city"),
    area: text("area"),
    addressLine: text("address_line"),
    lat: doublePrecision("lat"),
    lng: doublePrecision("lng"),
    budget: integer("budget"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    check("users_diet_check", sql`${t.diet} in ('veg','jain','eggetarian','nonveg')`),
    check("users_budget_check", sql`${t.budget} is null or ${t.budget} > 0`),
  ],
);

/** Browser sessions. The cookie holds a random secret; only its SHA-256 is stored. */
export const sessions = pgTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    expiresAt: ts("expires_at").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/** Bearer tokens for MCP clients and the REST API. Hashed at rest, shown once. */
export const apiTokens = pgTable(
  "api_tokens",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    label: text("label").notNull().default("MCP token"),
    /** Last 4 characters, so the user can tell tokens apart without us storing the secret. */
    hint: text("hint").notNull().default(""),
    createdAt: ts("created_at").notNull().defaultNow(),
    lastUsedAt: ts("last_used_at"),
    revokedAt: ts("revoked_at"),
  },
  (t) => [index("api_tokens_user_idx").on(t.userId)],
);

/* ───────────── catalogue (seeded from the dataset, ids kept as-is) ───────────── */

export const restaurants = pgTable(
  "restaurants",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    city: text("city").notNull(),
    cuisine: text("cuisine").notNull(),
    /** Sanitised text: the only description any API, tool or model ever sees. */
    description: text("description").notNull(),
    /** Original dataset text, kept for audit only. Never selected by the catalogue loader. */
    descriptionRaw: text("description_raw").notNull(),
    injectionFlagged: boolean("injection_flagged").notNull().default(false),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    rating: real("rating").notNull(),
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
    restaurantId: text("restaurant_id").notNull().references(() => restaurants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    vegType: text("veg_type").notNull(),
    jainFriendly: boolean("jain_friendly").notNull(),
    spiceLevel: integer("spice_level").notNull(),
    allergens: text("allergens").array().notNull().default(sql`'{}'::text[]`),
    price: integer("price").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    rating: real("rating").notNull(),
  },
  (t) => [
    index("dishes_restaurant_idx").on(t.restaurantId),
    check("dishes_veg_type_check", sql`${t.vegType} in ('veg','egg','nonveg')`),
  ],
);

/* ───────────── cart: one per user, one restaurant per cart ───────────── */

export const carts = pgTable("carts", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").references(() => restaurants.id),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const cartItems = pgTable(
  "cart_items",
  {
    userId: text("user_id").notNull().references(() => carts.userId, { onDelete: "cascade" }),
    dishId: text("dish_id").notNull().references(() => dishes.id),
    quantity: integer("quantity").notNull(),
    addedAt: ts("added_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.dishId] }),
    check("cart_items_quantity_check", sql`${t.quantity} > 0`),
  ],
);

/* ───────────── orders ───────────── */

/**
 * A confirmation is a server-side receipt that the user was shown one exact cart.
 * place_order only works with one that is unexpired, unused, owned by the caller and
 * whose cart_hash still matches the live cart.
 */
export const orderConfirmations = pgTable(
  "order_confirmations",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    cartHash: text("cart_hash").notNull(),
    total: integer("total").notNull(),
    /** The budget the total was judged against: the cap stated for this order, else the profile default. */
    budgetLimit: integer("budget_limit"),
    /** HIGH_VALUE and/or OVER_BUDGET: reasons this order needs a second explicit yes. */
    reconfirmReasons: text("reconfirm_reasons").array().notNull().default(sql`'{}'::text[]`),
    /** Set the first time place_order is refused for reconfirmation, i.e. the "ask again" happened. */
    challengedAt: ts("challenged_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
    expiresAt: ts("expires_at").notNull(),
    usedAt: ts("used_at"),
    orderId: text("order_id"),
  },
  (t) => [index("order_confirmations_user_idx").on(t.userId)],
);

export const orders = pgTable(
  "orders",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
    restaurantName: text("restaurant_name").notNull(),
    status: text("status").notNull().default("PLACED"),
    total: integer("total").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    travelMinutes: integer("travel_minutes").notNull(),
    etaMinutes: integer("eta_minutes").notNull(),
    deliveryAddress: text("delivery_address").notNull(),
    /** One place_order per confirmation, enforced by the database as well as by code. */
    confirmationId: text("confirmation_id").notNull().unique(),
    placedAt: ts("placed_at").notNull(),
    /** Real-clock instants at which the simulator moves the order forward. */
    acceptedAt: ts("accepted_at").notNull(),
    preparingAt: ts("preparing_at").notNull(),
    outForDeliveryAt: ts("out_for_delivery_at").notNull(),
    deliveredAt: ts("delivered_at").notNull(),
    cancelledAt: ts("cancelled_at"),
  },
  (t) => [
    index("orders_user_idx").on(t.userId, t.placedAt),
    check(
      "orders_status_check",
      sql`${t.status} in ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED')`,
    ),
  ],
);

/** Price and name are copied at order time so later menu changes never rewrite history. */
export const orderItems = pgTable(
  "order_items",
  {
    orderId: text("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
    dishId: text("dish_id").notNull(),
    name: text("name").notNull(),
    quantity: integer("quantity").notNull(),
    unitPrice: integer("unit_price").notNull(),
  },
  (t) => [primaryKey({ columns: [t.orderId, t.dishId] })],
);

/** Append-only status history written by the simulator. Unique per (order, status) so ticks are idempotent. */
export const orderEvents = pgTable(
  "order_events",
  {
    id: serial("id").primaryKey(),
    orderId: text("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    at: ts("at").notNull(),
  },
  (t) => [uniqueIndex("order_events_order_status_idx").on(t.orderId, t.status)],
);

/* ───────────── Genie ───────────── */

export const chatSessions = pgTable(
  "chat_sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** Small state machine owned by code, not by the model: pending confirmation, clarifications asked, stated budget. */
    state: jsonb("state").notNull().default(sql`'{}'::jsonb`),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("chat_sessions_user_idx").on(t.userId, t.updatedAt)],
);

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: serial("id").primaryKey(),
    sessionId: text("session_id").notNull().references(() => chatSessions.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** The raw chat-completions message (role, content, tool_calls, tool_call_id). */
    message: jsonb("message").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("chat_messages_session_idx").on(t.sessionId, t.id), index("chat_messages_user_idx").on(t.userId, t.createdAt)],
);

/** Audit ledger of every guardrail decision: what was blocked, for whom and why. */
export const guardEvents = pgTable(
  "guard_events",
  {
    id: serial("id").primaryKey(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    detail: jsonb("detail").notNull().default(sql`'{}'::jsonb`),
    at: ts("at").notNull().defaultNow(),
  },
  (t) => [index("guard_events_user_idx").on(t.userId, t.at)],
);
