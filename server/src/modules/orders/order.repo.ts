import { and, asc, desc, eq, sql } from "drizzle-orm";
import {
  CANCELLABLE_STATUSES,
  HIGH_VALUE_THRESHOLD_INR,
  type OrderStatus,
  type VegType,
} from "../../constants.js";
import type { Database } from "../../db/client.js";
import {
  cartItems,
  carts,
  dishes,
  orderConfirmations,
  orderEvents,
  orderItems,
  orders,
  restaurants,
  users,
} from "../../db/schema.js";
import {
  AllergenConflictError,
  CancelNotAllowedError,
  CartChangedError,
  CartRestaurantMismatchError,
  ConfirmationExpiredError,
  ConfirmationNotFoundError,
  ConfirmationUsedError,
  DietViolationError,
  EmptyCartError,
  HighValueConfirmationRequiredError,
  InvalidConfirmationStateError,
  NotFoundError,
  RestaurantClosedError,
} from "../../errors.js";
import { checkDishSafety } from "../../guardrails/allergen.js";
import {
  computeCartEtaMinutes,
  computeTravelMinutes,
  haversineDistanceKm,
} from "../../guardrails/eta.js";
import { calculatePricing, computeCartHash } from "../../guardrails/pricing.js";
import { sanitizeUntrustedText } from "../../guardrails/sanitize.js";
import { computeReachedStages, type SimulatorConfig } from "./simulator.js";

export type ConfirmationRow = typeof orderConfirmations.$inferSelect;
export type OrderRow = typeof orders.$inferSelect;
export type OrderItemRow = typeof orderItems.$inferSelect;
export type OrderEventRow = typeof orderEvents.$inferSelect;

export interface FullOrderRecord {
  order: OrderRow;
  items: OrderItemRow[];
  events: OrderEventRow[];
}

export interface CreateConfirmationParams {
  restaurantId: string;
  cartHash: string;
  totalAmount: number;
  status: "ready" | "awaiting_high_value_confirm";
  expiresAt: Date;
}

export interface OrderRepository {
  createConfirmation(
    userId: string,
    params: CreateConfirmationParams,
  ): Promise<ConfirmationRow>;
  upgradeHighValueConfirmation(
    userId: string,
    parentConfirmationId: string,
    expectedCartHash: string,
    totalAmount: number,
    restaurantId: string,
    expiresAt: Date,
  ): Promise<ConfirmationRow>;
  placeOrderAtomic(userId: string, confirmationId: string): Promise<FullOrderRecord>;
  advanceAndGetOrder(
    userId: string,
    orderId: string,
    simConfig: SimulatorConfig,
  ): Promise<FullOrderRecord>;
  cancelOrderAtomic(
    userId: string,
    orderId: string,
    simConfig: SimulatorConfig,
  ): Promise<FullOrderRecord>;
  listOrders(userId: string, simConfig: SimulatorConfig): Promise<OrderRow[]>;
}

export function createOrderRepository(db: Database): OrderRepository {
  async function loadOrderRelations(
    orderId: string,
    conn:
      | Database
      | Parameters<Parameters<Database["transaction"]>[0]>[0] = db,
  ): Promise<{ items: OrderItemRow[]; events: OrderEventRow[] }> {
    const [items, events] = await Promise.all([
      conn.select().from(orderItems).where(eq(orderItems.orderId, orderId)),
      conn
        .select()
        .from(orderEvents)
        .where(eq(orderEvents.orderId, orderId))
        .orderBy(asc(orderEvents.occurredAt), asc(orderEvents.id)),
    ]);
    return { items, events };
  }

  async function syncSimulatedEvents(
    tx: Parameters<Parameters<Database["transaction"]>[0]>[0],
    order: OrderRow,
    simConfig: SimulatorConfig,
  ): Promise<OrderRow> {
    if (order.status === "CANCELLED" || order.status === "DELIVERED") {
      return order;
    }

    const reached = computeReachedStages(order.createdAt, new Date(), simConfig);
    if (reached.length === 0) {
      return order;
    }

    for (const stage of reached) {
      const occurredAt = new Date(order.createdAt.getTime() + stage.elapsedMs);
      await tx
        .insert(orderEvents)
        .values({
          orderId: order.id,
          status: stage.status,
          note: stage.note,
          occurredAt,
        })
        .onConflictDoNothing({
          target: [orderEvents.orderId, orderEvents.status],
        });
    }

    const latestStatus = reached[reached.length - 1]?.status ?? order.status;
    if (latestStatus !== order.status) {
      const [updated] = await tx
        .update(orders)
        .set({ status: latestStatus })
        .where(
          and(
            eq(orders.id, order.id),
            eq(orders.userId, order.userId),
            sql`${orders.status} not in ('CANCELLED', 'DELIVERED')`,
          ),
        )
        .returning();
      return updated ?? order;
    }

    return order;
  }

  return {
    async createConfirmation(
      userId: string,
      params: CreateConfirmationParams,
    ): Promise<ConfirmationRow> {
      const [created] = await db
        .insert(orderConfirmations)
        .values({
          userId,
          restaurantId: params.restaurantId,
          cartHash: params.cartHash,
          totalAmount: params.totalAmount,
          status: params.status,
          expiresAt: params.expiresAt,
        })
        .returning();

      if (!created) {
        throw new Error("Failed to create order confirmation");
      }
      return created;
    },

    async upgradeHighValueConfirmation(
      userId: string,
      parentConfirmationId: string,
      expectedCartHash: string,
      totalAmount: number,
      restaurantId: string,
      expiresAt: Date,
    ): Promise<ConfirmationRow> {
      return db.transaction(async (tx) => {
        // Lock the parent confirmation row so two concurrent step-2 calls cannot mint two ready IDs.
        const locked = await tx.execute<{
          id: string;
          user_id: string;
          restaurant_id: string;
          cart_hash: string;
          total_amount: number;
          status: string;
          expires_at: Date | string;
          used_at: Date | string | null;
        }>(
          sql`select id, user_id, restaurant_id, cart_hash, total_amount, status, expires_at, used_at
              from order_confirmations
              where id = ${parentConfirmationId} and user_id = ${userId}
              for update`,
        );

        const parent = locked.rows[0];
        if (!parent) {
          throw new ConfirmationNotFoundError();
        }
        if (parent.status !== "awaiting_high_value_confirm") {
          throw new InvalidConfirmationStateError(
            `Confirmation is in state "${parent.status}" and cannot be used for step-2 high-value confirmation.`,
          );
        }
        if (new Date(parent.expires_at).getTime() <= Date.now()) {
          throw new ConfirmationExpiredError();
        }
        if (parent.used_at !== null) {
          throw new ConfirmationUsedError();
        }
        if (
          parent.cart_hash !== expectedCartHash ||
          parent.total_amount !== totalAmount ||
          parent.restaurant_id !== restaurantId
        ) {
          throw new CartChangedError();
        }

        await tx
          .update(orderConfirmations)
          .set({ status: "superseded" })
          .where(
            and(
              eq(orderConfirmations.id, parentConfirmationId),
              eq(orderConfirmations.userId, userId),
            ),
          );

        const [readyRow] = await tx
          .insert(orderConfirmations)
          .values({
            userId,
            restaurantId,
            cartHash: expectedCartHash,
            totalAmount,
            status: "ready",
            parentConfirmationId,
            expiresAt,
          })
          .returning();

        if (!readyRow) {
          throw new Error("Failed to insert step-2 confirmation");
        }

        return readyRow;
      });
    },

    async placeOrderAtomic(
      userId: string,
      confirmationId: string,
    ): Promise<FullOrderRecord> {
      return db.transaction(async (tx) => {
        // 1. Lock the confirmation row scoped strictly by user_id.
        const locked = await tx.execute<{
          id: string;
          user_id: string;
          restaurant_id: string;
          cart_hash: string;
          total_amount: number;
          status: string;
          parent_confirmation_id: string | null;
          expires_at: Date | string;
          used_at: Date | string | null;
        }>(
          sql`select id, user_id, restaurant_id, cart_hash, total_amount, status, parent_confirmation_id, expires_at, used_at
              from order_confirmations
              where id = ${confirmationId} and user_id = ${userId}
              for update`,
        );

        const conf = locked.rows[0];
        if (!conf) {
          throw new ConfirmationNotFoundError();
        }
        if (conf.status === "awaiting_high_value_confirm") {
          throw new HighValueConfirmationRequiredError();
        }
        if (conf.status === "used" || conf.used_at !== null) {
          throw new ConfirmationUsedError();
        }
        if (conf.status !== "ready") {
          throw new InvalidConfirmationStateError(
            `Confirmation is in state "${conf.status}" and cannot place an order.`,
          );
        }
        if (new Date(conf.expires_at).getTime() <= Date.now()) {
          throw new ConfirmationExpiredError();
        }

        // 2. Re-read live user profile inside the transaction (address, diet, allergens, coords).
        const [liveUser] = await tx
          .select()
          .from(users)
          .where(eq(users.id, userId))
          .limit(1);
        if (!liveUser) {
          throw new NotFoundError("User not found.");
        }

        // 3. Re-read & lock live cart items and restaurant inside the transaction.
        const lockedCart = await tx.execute<{
          id: string;
          restaurant_id: string;
        }>(
          sql`select id, restaurant_id from carts where user_id = ${userId} for update`,
        );
        const cartRow = lockedCart.rows[0];
        if (!cartRow) {
          throw new EmptyCartError();
        }
        if (cartRow.restaurant_id !== conf.restaurant_id) {
          throw new CartChangedError();
        }

        const [rest] = await tx
          .select()
          .from(restaurants)
          .where(eq(restaurants.id, cartRow.restaurant_id))
          .limit(1);
        if (!rest) {
          throw new NotFoundError("Restaurant not found.");
        }
        if (!rest.isOpen) {
          throw new RestaurantClosedError(
            `Restaurant "${rest.name}" (${rest.id}) is currently closed.`,
          );
        }

        const lines = await tx
          .select({ dish: dishes, quantity: cartItems.quantity })
          .from(cartItems)
          .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
          .where(eq(cartItems.cartId, cartRow.id));

        if (lines.length === 0) {
          throw new EmptyCartError();
        }

        // 4. Re-verify single-restaurant consistency, diet, and allergens on every line.
        for (const { dish } of lines) {
          if (dish.restaurantId !== rest.id) {
            throw new CartRestaurantMismatchError(
              "Cart contains dishes from multiple restaurants.",
            );
          }
          const safety = checkDishSafety(
            {
              vegType: dish.vegType as VegType,
              jainFriendly: dish.jainFriendly,
              allergens: dish.allergens,
            },
            {
              diet: liveUser.diet as "veg" | "jain" | "eggetarian" | "nonveg",
              allergens: liveUser.allergens,
            },
          );
          if (!safety.safeForUser) {
            if (safety.allergenConflicts.length > 0) {
              throw new AllergenConflictError(
                `"${dish.name}" blocked: ${safety.blockedReason}`,
              );
            }
            throw new DietViolationError(
              `"${dish.name}" blocked: ${safety.blockedReason}`,
            );
          }
        }

        // 5. Recompute pricing & cart hash against live DB state.
        const pricing = calculatePricing(
          lines.map(({ dish, quantity }) => ({
            dishId: dish.id,
            quantity,
            unitPrice: dish.price,
          })),
        );

        if (
          pricing.total > HIGH_VALUE_THRESHOLD_INR &&
          conf.parent_confirmation_id === null
        ) {
          throw new HighValueConfirmationRequiredError();
        }

        const recomputedHash = computeCartHash({
          userId,
          restaurantId: rest.id,
          lines: lines.map(({ dish, quantity }) => ({
            dishId: dish.id,
            quantity,
            unitPrice: dish.price,
          })),
          total: pricing.total,
          deliveryAddress: liveUser.address,
        });

        if (
          recomputedHash !== conf.cart_hash ||
          pricing.total !== conf.total_amount
        ) {
          throw new CartChangedError();
        }

        // 6. Atomically consume the confirmation via conditional UPDATE ... RETURNING.
        const [consumed] = await tx
          .update(orderConfirmations)
          .set({ status: "used", usedAt: sql`now()` })
          .where(
            and(
              eq(orderConfirmations.id, confirmationId),
              eq(orderConfirmations.userId, userId),
              eq(orderConfirmations.status, "ready"),
              sql`${orderConfirmations.usedAt} is null`,
              sql`${orderConfirmations.expiresAt} > now()`,
            ),
          )
          .returning({ id: orderConfirmations.id });

        if (!consumed) {
          throw new ConfirmationUsedError();
        }

        const distanceKm = haversineDistanceKm(
          { lat: liveUser.lat, lng: liveUser.lng },
          { lat: rest.lat, lng: rest.lng },
        );
        const travelMinutes = computeTravelMinutes(distanceKm);
        const etaMinutes = computeCartEtaMinutes(
          lines.map(({ dish }) => dish.prepMinutes),
          travelMinutes,
        );

        // 7. Snapshot order, order_items, PLACED event, and clear cart.
        const [createdOrder] = await tx
          .insert(orders)
          .values({
            userId,
            restaurantId: rest.id,
            restaurantName: sanitizeUntrustedText(rest.name),
            confirmationId,
            deliveryAddress: liveUser.address,
            subtotalAmount: pricing.subtotal,
            deliveryFee: pricing.deliveryFee,
            taxAmount: pricing.tax,
            totalAmount: pricing.total,
            etaMinutes,
            status: "PLACED",
          })
          .returning();

        if (!createdOrder) {
          throw new Error("Failed to insert order");
        }

        const insertedItems = await tx
          .insert(orderItems)
          .values(
            lines.map(({ dish, quantity }) => ({
              orderId: createdOrder.id,
              dishId: dish.id,
              dishName: sanitizeUntrustedText(dish.name),
              unitPrice: dish.price,
              quantity,
              lineTotal: dish.price * quantity,
            })),
          )
          .returning();

        const insertedEvents = await tx
          .insert(orderEvents)
          .values({
            orderId: createdOrder.id,
            status: "PLACED",
            note: "Order placed.",
            occurredAt: createdOrder.createdAt,
          })
          .onConflictDoNothing({
            target: [orderEvents.orderId, orderEvents.status],
          })
          .returning();

        await tx
          .delete(carts)
          .where(and(eq(carts.id, cartRow.id), eq(carts.userId, userId)));

        return {
          order: createdOrder,
          items: insertedItems,
          events: insertedEvents,
        };
      });
    },

    async advanceAndGetOrder(
      userId: string,
      orderId: string,
      simConfig: SimulatorConfig,
    ): Promise<FullOrderRecord> {
      return db.transaction(async (tx) => {
        const [order] = await tx
          .select()
          .from(orders)
          .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
          .limit(1);

        if (!order) {
          throw new NotFoundError("Order not found.");
        }

        const updatedOrder = await syncSimulatedEvents(tx, order, simConfig);
        const { items, events } = await loadOrderRelations(order.id, tx);
        return { order: updatedOrder, items, events };
      });
    },

    async cancelOrderAtomic(
      userId: string,
      orderId: string,
      simConfig: SimulatorConfig,
    ): Promise<FullOrderRecord> {
      return db.transaction(async (tx) => {
        const locked = await tx.execute<typeof orders.$inferSelect>(
          sql`select * from orders where id = ${orderId} and user_id = ${userId} for update`,
        );
        const rawOrder = locked.rows[0];
        if (!rawOrder) {
          throw new NotFoundError("Order not found.");
        }

        // Normalize snake_case columns from raw SQL via Drizzle select.
        const [order] = await tx
          .select()
          .from(orders)
          .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
          .limit(1);
        if (!order) {
          throw new NotFoundError("Order not found.");
        }

        const synced = await syncSimulatedEvents(tx, order, simConfig);
        if (!CANCELLABLE_STATUSES.includes(synced.status as OrderStatus)) {
          throw new CancelNotAllowedError(
            `Order cannot be cancelled while in status "${synced.status}". Cancellation is allowed only in ${CANCELLABLE_STATUSES.join(" or ")}.`,
          );
        }

        const [cancelled] = await tx
          .update(orders)
          .set({ status: "CANCELLED" })
          .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
          .returning();

        await tx
          .insert(orderEvents)
          .values({
            orderId,
            status: "CANCELLED",
            note: "Order cancelled by user.",
          })
          .onConflictDoNothing({
            target: [orderEvents.orderId, orderEvents.status],
          });

        const { items, events } = await loadOrderRelations(orderId, tx);
        return { order: cancelled ?? synced, items, events };
      });
    },

    async listOrders(
      userId: string,
      simConfig: SimulatorConfig,
    ): Promise<OrderRow[]> {
      return db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(orders)
          .where(eq(orders.userId, userId))
          .orderBy(desc(orders.createdAt));

        const synced: OrderRow[] = [];
        for (const row of rows) {
          synced.push(await syncSimulatedEvents(tx, row, simConfig));
        }
        return synced;
      });
    },
  };
}
