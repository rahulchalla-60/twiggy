import { and, eq, sql } from "drizzle-orm";
import { MAX_CART_ITEM_QTY } from "../../constants.js";
import type { Database } from "../../db/client.js";
import { cartItems, carts, dishes, restaurants } from "../../db/schema.js";
import { CartRestaurantMismatchError, DomainError } from "../../errors.js";
import type { DishRow, RestaurantRow } from "../catalog/catalog.repo.js";

export type DbOrTx =
  | Database
  | Parameters<Parameters<Database["transaction"]>[0]>[0];

export interface CartItemWithDish {
  dish: DishRow;
  quantity: number;
}

export interface CartWithDetails {
  cartId: string;
  restaurant: RestaurantRow;
  items: CartItemWithDish[];
}

export interface CartRepository {
  getCartWithItems(userId: string, conn?: DbOrTx): Promise<CartWithDetails | null>;
  upsertItem(
    userId: string,
    restaurantId: string,
    dishId: string,
    quantity: number,
    mode: "add" | "set",
    replaceCart: boolean,
  ): Promise<void>;
  removeItem(userId: string, dishId: string): Promise<boolean>;
  clearCart(userId: string, conn?: DbOrTx): Promise<void>;
}

export function createCartRepository(db: Database): CartRepository {
  return {
    async getCartWithItems(
      userId: string,
      conn: DbOrTx = db,
    ): Promise<CartWithDetails | null> {
      const [cart] = await conn
        .select({
          cartId: carts.id,
          restaurant: restaurants,
        })
        .from(carts)
        .innerJoin(restaurants, eq(carts.restaurantId, restaurants.id))
        .where(eq(carts.userId, userId))
        .limit(1);

      if (!cart) {
        return null;
      }

      const rows = await conn
        .select({
          dish: dishes,
          quantity: cartItems.quantity,
        })
        .from(cartItems)
        .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
        .where(eq(cartItems.cartId, cart.cartId));

      if (rows.length === 0) {
        return null;
      }

      return {
        cartId: cart.cartId,
        restaurant: cart.restaurant,
        items: rows,
      };
    },

    async upsertItem(
      userId: string,
      restaurantId: string,
      dishId: string,
      quantity: number,
      mode: "add" | "set",
      replaceCart: boolean,
    ): Promise<void> {
      await db.transaction(async (tx) => {
        // Ensure a single cart row exists per user and lock it so concurrent adds cannot
        // race on single-restaurant enforcement or cumulative MAX_CART_ITEM_QTY.
        const lockedCartRows = await tx.execute<{
          id: string;
          restaurant_id: string;
        }>(
          sql`select id, restaurant_id from carts where user_id = ${userId} for update`,
        );
        let cartRow = lockedCartRows.rows[0];

        if (!cartRow) {
          const [inserted] = await tx
            .insert(carts)
            .values({ userId, restaurantId })
            .onConflictDoNothing()
            .returning({ id: carts.id, restaurant_id: carts.restaurantId });

          if (inserted) {
            cartRow = inserted;
          } else {
            const retryRows = await tx.execute<{
              id: string;
              restaurant_id: string;
            }>(
              sql`select id, restaurant_id from carts where user_id = ${userId} for update`,
            );
            cartRow = retryRows.rows[0];
          }
        }

        if (!cartRow) {
          throw new Error("Failed to acquire user cart lock");
        }

        if (cartRow.restaurant_id !== restaurantId) {
          if (!replaceCart) {
            throw new CartRestaurantMismatchError(
              `Your cart already contains items from restaurant ${cartRow.restaurant_id}. Pass replace_cart: true to switch to ${restaurantId}.`,
            );
          }
          await tx.delete(cartItems).where(eq(cartItems.cartId, cartRow.id));
          await tx
            .update(carts)
            .set({ restaurantId, updatedAt: sql`now()` })
            .where(and(eq(carts.id, cartRow.id), eq(carts.userId, userId)));
        }

        const [existingItem] = await tx
          .select({ id: cartItems.id, quantity: cartItems.quantity })
          .from(cartItems)
          .where(
            and(
              eq(cartItems.cartId, cartRow.id),
              eq(cartItems.dishId, dishId),
            ),
          )
          .limit(1);

        const nextQty =
          mode === "add" && existingItem
            ? existingItem.quantity + quantity
            : quantity;

        if (nextQty > MAX_CART_ITEM_QTY) {
          throw new DomainError(
            "VALIDATION_ERROR",
            `Quantity cannot exceed ${MAX_CART_ITEM_QTY} per dish (requested total: ${nextQty}).`,
            400,
          );
        }

        if (existingItem) {
          await tx
            .update(cartItems)
            .set({ quantity: nextQty })
            .where(eq(cartItems.id, existingItem.id));
        } else {
          await tx.insert(cartItems).values({
            cartId: cartRow.id,
            dishId,
            quantity: nextQty,
          });
        }

        await tx
          .update(carts)
          .set({ updatedAt: sql`now()` })
          .where(and(eq(carts.id, cartRow.id), eq(carts.userId, userId)));
      });
    },

    async removeItem(userId: string, dishId: string): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [cart] = await tx
          .select({ id: carts.id })
          .from(carts)
          .where(eq(carts.userId, userId))
          .limit(1);

        if (!cart) {
          return false;
        }

        const deleted = await tx
          .delete(cartItems)
          .where(
            and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dishId)),
          )
          .returning({ id: cartItems.id });

        const [remaining] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(cartItems)
          .where(eq(cartItems.cartId, cart.id));

        if (!remaining || remaining.count === 0) {
          await tx
            .delete(carts)
            .where(and(eq(carts.id, cart.id), eq(carts.userId, userId)));
        } else {
          await tx
            .update(carts)
            .set({ updatedAt: sql`now()` })
            .where(and(eq(carts.id, cart.id), eq(carts.userId, userId)));
        }

        return deleted.length > 0;
      });
    },

    async clearCart(userId: string, conn: DbOrTx = db): Promise<void> {
      await conn.delete(carts).where(eq(carts.userId, userId));
    },
  };
}
