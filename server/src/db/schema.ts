import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { HIGH_VALUE_THRESHOLD_INR } from "../constants.js";

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    email: text("email").notNull().unique(),
    passwordHash: text("password_hash").notNull(),
    address: text("address").notNull(),
    city: text("city").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    diet: text("diet").notNull(),
    allergens: text("allergens").array().notNull().default(sql`'{}'::text[]`),
    budget: integer("budget"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "users_diet_check",
      sql`${table.diet} in ('veg', 'jain', 'eggetarian', 'nonveg')`,
    ),
    check("users_budget_check", sql`${table.budget} is null or ${table.budget} > 0`),
  ],
);

export const authTokens = pgTable(
  "auth_tokens",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("auth_tokens_user_idx").on(table.userId)],
);

export const restaurants = pgTable(
  "restaurants",
  {
    id: text("id").primaryKey(), // Exact dataset IDs: R001-R120
    name: text("name").notNull(),
    city: text("city").notNull(),
    cuisine: text("cuisine").notNull(),
    description: text("description").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    rating: doublePrecision("rating").notNull(),
    openHours: text("open_hours").notNull(),
    isOpen: boolean("is_open").notNull(),
    priceBand: integer("price_band").notNull(),
  },
  (table) => [
    index("restaurants_city_idx").on(table.city),
    index("restaurants_cuisine_idx").on(table.cuisine),
    index("restaurants_is_open_idx").on(table.isOpen),
  ],
);

export const dishes = pgTable(
  "dishes",
  {
    id: text("id").primaryKey(), // Exact dataset IDs: D0001-D3000
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    baseName: text("base_name").notNull(),
    vegType: text("veg_type").notNull(),
    jainFriendly: boolean("jain_friendly").notNull(),
    isDessert: boolean("is_dessert").notNull().default(false),
    spiceLevel: integer("spice_level").notNull(),
    allergens: text("allergens").array().notNull().default(sql`'{}'::text[]`),
    price: integer("price").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    rating: doublePrecision("rating").notNull(),
  },
  (table) => [
    index("dishes_restaurant_idx").on(table.restaurantId),
    index("dishes_base_name_idx").on(table.baseName),
    index("dishes_veg_type_idx").on(table.vegType),
    index("dishes_jain_idx").on(table.jainFriendly),
    index("dishes_price_idx").on(table.price),
    check(
      "dishes_veg_type_check",
      sql`${table.vegType} in ('veg', 'egg', 'nonveg')`,
    ),
    // Dataset has 430 dishes with spice_level = 0 (README incorrectly says 1-5)
    check(
      "dishes_spice_level_check",
      sql`${table.spiceLevel} >= 0 and ${table.spiceLevel} <= 5`,
    ),
    check("dishes_price_check", sql`${table.price} > 0`),
    check("dishes_prep_minutes_check", sql`${table.prepMinutes} > 0`),
  ],
);

export const carts = pgTable("carts", {
  id: uuid("id").defaultRandom().primaryKey(),
  // .unique() already creates a B-tree unique index on user_id; no duplicate index needed.
  userId: uuid("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id")
    .notNull()
    .references(() => restaurants.id, { onDelete: "restrict" }),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const cartItems = pgTable(
  "cart_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    cartId: uuid("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id, { onDelete: "restrict" }),
    quantity: integer("quantity").notNull(),
  },
  (table) => [
    uniqueIndex("cart_items_cart_dish_uidx").on(table.cartId, table.dishId),
    check("cart_items_qty_check", sql`${table.quantity} > 0`),
  ],
);

export const orderConfirmations = pgTable(
  "order_confirmations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "restrict" }),
    cartHash: text("cart_hash").notNull(),
    totalAmount: integer("total_amount").notNull(),
    status: text("status").notNull(),
    parentConfirmationId: uuid("parent_confirmation_id"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("order_confirmations_user_created_idx").on(
      table.userId,
      table.createdAt,
    ),
    foreignKey({
      columns: [table.parentConfirmationId],
      foreignColumns: [table.id],
      name: "order_confirmations_parent_fk",
    }).onDelete("no action"),
    check(
      "order_confirmations_status_check",
      sql`${table.status} in ('ready', 'awaiting_high_value_confirm', 'used', 'superseded')`,
    ),
    check(
      "order_confirmations_total_check",
      sql`${table.totalAmount} > 0`,
    ),
    check(
      "order_confirmations_parent_not_self_check",
      sql`${table.parentConfirmationId} is null or ${table.parentConfirmationId} <> ${table.id}`,
    ),
    check(
      "order_confirmations_high_value_check",
      sql`${table.status} not in ('ready', 'used') or ${table.totalAmount} <= ${sql.raw(String(HIGH_VALUE_THRESHOLD_INR))} or ${table.parentConfirmationId} is not null`,
    ),
  ],
);

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "restrict" }),
    restaurantName: text("restaurant_name").notNull(),
    // NO ACTION (checked at end of statement) avoids sibling-cascade failure when deleting a user with orders.
    confirmationId: uuid("confirmation_id")
      .notNull()
      .unique()
      .references(() => orderConfirmations.id, { onDelete: "no action" }),
    deliveryAddress: text("delivery_address").notNull(),
    subtotalAmount: integer("subtotal_amount").notNull(),
    deliveryFee: integer("delivery_fee").notNull().default(0),
    taxAmount: integer("tax_amount").notNull().default(0),
    totalAmount: integer("total_amount").notNull(),
    etaMinutes: integer("eta_minutes").notNull(),
    status: text("status").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("orders_user_created_idx").on(table.userId, table.createdAt),
    check(
      "orders_status_check",
      sql`${table.status} in ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED')`,
    ),
    check(
      "orders_amounts_check",
      sql`${table.subtotalAmount} > 0 and ${table.deliveryFee} >= 0 and ${table.taxAmount} >= 0`,
    ),
    check(
      "orders_total_check",
      sql`${table.totalAmount} = ${table.subtotalAmount} + ${table.deliveryFee} + ${table.taxAmount}`,
    ),
  ],
);

export const orderItems = pgTable(
  "order_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    dishId: text("dish_id").notNull(),
    dishName: text("dish_name").notNull(), // Snapshot at order time
    unitPrice: integer("unit_price").notNull(), // Snapshot at order time
    quantity: integer("quantity").notNull(),
    lineTotal: integer("line_total").notNull(),
  },
  (table) => [
    index("order_items_order_idx").on(table.orderId),
    check("order_items_qty_check", sql`${table.quantity} > 0`),
    check("order_items_price_check", sql`${table.unitPrice} > 0`),
    check(
      "order_items_line_total_check",
      sql`${table.lineTotal} = ${table.unitPrice} * ${table.quantity}`,
    ),
  ],
);

export const orderEvents = pgTable(
  "order_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    note: text("note"),
    occurredAt: timestamp("occurred_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Prevents duplicate status rows under concurrent lazy simulator reads
    uniqueIndex("order_events_order_status_uidx").on(
      table.orderId,
      table.status,
    ),
    check(
      "order_events_status_check",
      sql`${table.status} in ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED')`,
    ),
  ],
);

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sessionId: uuid("session_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    content: text("content").notNull(),
    toolCalls: jsonb("tool_calls"),
    toolResults: jsonb("tool_results"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("chat_messages_session_created_idx").on(
      table.sessionId,
      table.createdAt,
    ),
    index("chat_messages_user_idx").on(table.userId),
    check(
      "chat_messages_role_check",
      sql`${table.role} in ('user', 'assistant', 'tool')`,
    ),
  ],
);
