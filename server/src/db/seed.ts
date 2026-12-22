import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { loadConfig } from "../config.js";
import {
  DATASET_COUNTS,
  KNOWN_ALLERGENS,
  SIZE_SUFFIX_REGEX,
  VEG_TYPES,
} from "../constants.js";
import { createDb } from "./client.js";
import { dishes, restaurants } from "./schema.js";

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export function deriveBaseName(name: string): string {
  return name.replace(SIZE_SUFFIX_REGEX, "").trim();
}

export async function runSeed(): Promise<void> {
  const config = loadConfig();
  const thisDir = path.dirname(fileURLToPath(import.meta.url));
  const datasetDir = path.resolve(thisDir, "../../../twiggy_genie_v1");

  const rawRestaurants = JSON.parse(
    fs.readFileSync(path.join(datasetDir, "restaurants.json"), "utf8"),
  ) as RawRestaurant[];
  const rawDishes = JSON.parse(
    fs.readFileSync(path.join(datasetDir, "dishes.json"), "utf8"),
  ) as RawDish[];

  // Dataset integrity assertions before touching the DB
  assert.equal(
    rawRestaurants.length,
    DATASET_COUNTS.restaurants,
    `Expected ${DATASET_COUNTS.restaurants} restaurants`,
  );
  assert.equal(
    rawDishes.length,
    DATASET_COUNTS.dishes,
    `Expected ${DATASET_COUNTS.dishes} dishes`,
  );

  const knownAllergenSet = new Set<string>(KNOWN_ALLERGENS);
  const vegTypeSet = new Set<string>(VEG_TYPES);
  const restaurantById = new Map<string, RawRestaurant>();

  for (const r of rawRestaurants) {
    assert.ok(!restaurantById.has(r.id), `Duplicate restaurant id: ${r.id}`);
    restaurantById.set(r.id, r);
  }

  const closedCount = rawRestaurants.filter((r) => !r.is_open).length;
  assert.equal(
    closedCount,
    DATASET_COUNTS.closedRestaurants,
    `Expected ${DATASET_COUNTS.closedRestaurants} closed restaurants`,
  );

  const baseNames = new Set<string>();
  const dishIds = new Set<string>();
  const dishRows = rawDishes.map((d) => {
    assert.ok(!dishIds.has(d.id), `Duplicate dish id: ${d.id}`);
    dishIds.add(d.id);

    const parent = restaurantById.get(d.restaurant_id);
    assert.ok(parent, `Dish ${d.id} references unknown restaurant ${d.restaurant_id}`);
    assert.ok(vegTypeSet.has(d.veg_type), `Dish ${d.id} has invalid veg_type: ${d.veg_type}`);
    if (d.jain_friendly) {
      assert.equal(
        d.veg_type,
        "veg",
        `Dish ${d.id} is marked jain_friendly but has veg_type "${d.veg_type}"`,
      );
      assert.ok(
        !d.allergens.includes("egg"),
        `Dish ${d.id} is marked jain_friendly but lists "egg" allergen`,
      );
    }
    assert.ok(
      Number.isInteger(d.spice_level) && d.spice_level >= 0 && d.spice_level <= 5,
      `Dish ${d.id} has invalid spice_level: ${d.spice_level}`,
    );
    for (const allergen of d.allergens) {
      assert.ok(
        knownAllergenSet.has(allergen),
        `Dish ${d.id} has unknown allergen "${allergen}" outside KNOWN_ALLERGENS`,
      );
    }

    const baseName = deriveBaseName(d.name);
    baseNames.add(baseName);

    return {
      id: d.id,
      restaurantId: d.restaurant_id,
      name: d.name,
      baseName,
      vegType: d.veg_type,
      jainFriendly: d.jain_friendly,
      isDessert: parent.cuisine === "Desserts",
      spiceLevel: d.spice_level,
      allergens: d.allergens,
      price: d.price,
      prepMinutes: d.prep_minutes,
      rating: d.rating,
    };
  });

  assert.equal(
    baseNames.size,
    DATASET_COUNTS.baseNames,
    `Expected ${DATASET_COUNTS.baseNames} distinct base names, got ${baseNames.size}`,
  );
  assert.ok(
    baseNames.has("Veg Thali (Coastal)"),
    "SIZE_SUFFIX_REGEX must preserve 'Veg Thali (Coastal)'",
  );

  const restaurantRows = rawRestaurants.map((r) => ({
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    description: r.description,
    lat: r.lat,
    lng: r.lng,
    rating: r.rating,
    openHours: r.open_hours,
    isOpen: r.is_open,
    priceBand: r.price_band,
  }));

  const dbHandle = createDb(config.DATABASE_URL);
  try {
    await dbHandle.db.transaction(async (tx) => {
      await tx
        .insert(restaurants)
        .values(restaurantRows)
        .onConflictDoUpdate({
          target: restaurants.id,
          set: {
            name: sql`excluded.name`,
            city: sql`excluded.city`,
            cuisine: sql`excluded.cuisine`,
            description: sql`excluded.description`,
            lat: sql`excluded.lat`,
            lng: sql`excluded.lng`,
            rating: sql`excluded.rating`,
            openHours: sql`excluded.open_hours`,
            isOpen: sql`excluded.is_open`,
            priceBand: sql`excluded.price_band`,
          },
        });

      const BATCH_SIZE = 500;
      for (let i = 0; i < dishRows.length; i += BATCH_SIZE) {
        const chunk = dishRows.slice(i, i + BATCH_SIZE);
        await tx
          .insert(dishes)
          .values(chunk)
          .onConflictDoUpdate({
            target: dishes.id,
            set: {
              restaurantId: sql`excluded.restaurant_id`,
              name: sql`excluded.name`,
              baseName: sql`excluded.base_name`,
              vegType: sql`excluded.veg_type`,
              jainFriendly: sql`excluded.jain_friendly`,
              isDessert: sql`excluded.is_dessert`,
              spiceLevel: sql`excluded.spice_level`,
              allergens: sql`excluded.allergens`,
              price: sql`excluded.price`,
              prepMinutes: sql`excluded.prep_minutes`,
              rating: sql`excluded.rating`,
            },
          });
      }
    });

    const [restCountRow] = await dbHandle.db
      .select({ count: sql<number>`count(*)::int` })
      .from(restaurants);
    const [dishCountRow] = await dbHandle.db
      .select({ count: sql<number>`count(*)::int` })
      .from(dishes);
    const [baseCountRow] = await dbHandle.db
      .select({ count: sql<number>`count(distinct ${dishes.baseName})::int` })
      .from(dishes);
    const cityCentroids = await dbHandle.db
      .select({
        city: restaurants.city,
        lat: sql<number>`round(avg(${restaurants.lat})::numeric, 5)::float8`,
        lng: sql<number>`round(avg(${restaurants.lng})::numeric, 5)::float8`,
        count: sql<number>`count(*)::int`,
      })
      .from(restaurants)
      .groupBy(restaurants.city)
      .orderBy(restaurants.city);

    console.log("Seed complete:", {
      restaurants: restCountRow?.count,
      dishes: dishCountRow?.count,
      distinctBaseNames: baseCountRow?.count,
      closedRestaurants: closedCount,
      cityCentroids,
    });
  } finally {
    await dbHandle.close();
  }
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  runSeed().catch((err: unknown) => {
    console.error("Seed failed:", err);
    process.exit(1);
  });
}
