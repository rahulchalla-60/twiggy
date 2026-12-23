import { eq } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import { dishes, restaurants } from "../../db/schema.js";

export type RestaurantRow = typeof restaurants.$inferSelect;
export type DishRow = typeof dishes.$inferSelect;

export interface DishWithRestaurant {
  dish: DishRow;
  restaurant: RestaurantRow;
}

export interface CatalogRepository {
  getAllRestaurants(): Promise<RestaurantRow[]>;
  getAllDishes(): Promise<DishRow[]>;
  getRestaurantById(restaurantId: string): Promise<RestaurantRow | null>;
  getDishesByRestaurantId(restaurantId: string): Promise<DishRow[]>;
  getDishWithRestaurant(dishId: string): Promise<DishWithRestaurant | null>;
}

export function createCatalogRepository(db: Database): CatalogRepository {
  return {
    async getAllRestaurants(): Promise<RestaurantRow[]> {
      return db.select().from(restaurants);
    },

    async getAllDishes(): Promise<DishRow[]> {
      return db.select().from(dishes);
    },

    async getRestaurantById(
      restaurantId: string,
    ): Promise<RestaurantRow | null> {
      const [row] = await db
        .select()
        .from(restaurants)
        .where(eq(restaurants.id, restaurantId))
        .limit(1);
      return row ?? null;
    },

    async getDishesByRestaurantId(restaurantId: string): Promise<DishRow[]> {
      return db
        .select()
        .from(dishes)
        .where(eq(dishes.restaurantId, restaurantId));
    },

    async getDishWithRestaurant(
      dishId: string,
    ): Promise<DishWithRestaurant | null> {
      const [row] = await db
        .select({ dish: dishes, restaurant: restaurants })
        .from(dishes)
        .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
        .where(eq(dishes.id, dishId))
        .limit(1);
      return row ?? null;
    },
  };
}
