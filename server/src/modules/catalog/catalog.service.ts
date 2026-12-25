import {
  MAX_ALTERNATIVES,
  MAX_MATCHED_DISHES,
  type VegType,
} from "../../constants.js";
import { type AlternativeDish, NotFoundError } from "../../errors.js";
import {
  checkDishSafety,
  findUnverifiedAllergens,
} from "../../guardrails/allergen.js";
import {
  computeDishEtaMinutes,
  computeTravelMinutes,
  haversineDistanceKm,
  isCrossCity,
} from "../../guardrails/eta.js";
import {
  sanitizeUntrustedText,
  wrapUntrustedDescription,
} from "../../guardrails/sanitize.js";
import {
  GetMenuInputSchema,
  SearchRestaurantsInputSchema,
  type GetMenuInput,
  type SearchRestaurantsInput,
} from "../../schemas.js";
import type { AuthUser } from "../auth/auth.repo.js";
import type {
  CatalogRepository,
  DishRow,
  RestaurantRow,
} from "./catalog.repo.js";
import { fuzzyScore, isDessertQuery } from "./fuzzy.js";

export interface DishResult {
  id: string;
  name: string;
  price: number;
  spice_level: number;
  prep_minutes: number;
  eta_minutes: number;
  rating: number;
  veg_type: VegType;
  jain_friendly: boolean;
  allergens: string[];
  safe_for_user: boolean;
  blocked_reason: string | null;
}

export interface SearchRestaurantResult {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  price_band: number;
  is_open: boolean;
  open_hours: string;
  distance_km: number;
  eta_minutes: number;
  cross_city: boolean;
  untrusted_description: string;
  matched_dishes: DishResult[];
  blocked_count: number;
}

export interface SearchRestaurantsResponse {
  restaurants: SearchRestaurantResult[];
  total_matches: number;
  cross_city_suggestions: SearchRestaurantResult[];
  unverified_allergens: string[];
  unverified_warning: string | null;
}

export interface GetMenuResponse {
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    rating: number;
    price_band: number;
    is_open: boolean;
    open_hours: string;
    distance_km: number;
    travel_minutes: number;
    cross_city: boolean;
    eta_warning: string | null;
    untrusted_description: string;
  };
  dishes: DishResult[];
  blocked_count: number;
  unverified_allergens: string[];
  unverified_warning: string | null;
}

export interface CatalogService {
  searchRestaurants(
    user: AuthUser,
    input: Partial<SearchRestaurantsInput>,
  ): Promise<SearchRestaurantsResponse>;
  getMenu(user: AuthUser, input: GetMenuInput): Promise<GetMenuResponse>;
  findSafeAlternatives(
    user: AuthUser,
    targetDish: DishRow | null,
    targetRestaurant: RestaurantRow,
    limit?: number,
  ): Promise<AlternativeDish[]>;
}

function buildUnverifiedWarning(unverified: string[]): string | null {
  if (unverified.length === 0) {
    return null;
  }
  return `Cannot verify allergen(s) against catalog tags: ${unverified.join(", ")}. Confirm ingredients directly before ordering.`;
}

function toDishResult(
  dish: DishRow,
  travelMinutes: number,
  user: AuthUser,
): { result: DishResult; safe: boolean } {
  const safety = checkDishSafety(
    {
      vegType: dish.vegType as VegType,
      jainFriendly: dish.jainFriendly,
      allergens: dish.allergens,
    },
    { diet: user.diet, allergens: user.allergens },
  );

  return {
    safe: safety.safeForUser,
    result: {
      id: dish.id,
      name: sanitizeUntrustedText(dish.name),
      price: dish.price,
      spice_level: dish.spiceLevel,
      prep_minutes: dish.prepMinutes,
      eta_minutes: computeDishEtaMinutes(dish.prepMinutes, travelMinutes),
      rating: dish.rating,
      veg_type: dish.vegType as VegType,
      jain_friendly: dish.jainFriendly,
      allergens: dish.allergens,
      safe_for_user: safety.safeForUser,
      blocked_reason: safety.blockedReason,
    },
  };
}

export function createCatalogService(repo: CatalogRepository): CatalogService {
  return {
    async searchRestaurants(
      user: AuthUser,
      rawInput: Partial<SearchRestaurantsInput>,
    ): Promise<SearchRestaurantsResponse> {
      const input = SearchRestaurantsInputSchema.parse(rawInput);
      const targetCity = input.city ?? user.city;
      const unverified = findUnverifiedAllergens(user.allergens);
      const unverifiedWarning = buildUnverifiedWarning(unverified);

      const hasDishLevelFilter =
        input.query !== undefined ||
        input.cuisine !== undefined ||
        input.veg_only === true ||
        input.jain_only === true ||
        input.max_price !== undefined ||
        input.max_eta_minutes !== undefined ||
        input.min_spice !== undefined ||
        input.max_spice !== undefined;

      const [allRestaurants, allDishes] = await Promise.all([
        repo.getAllRestaurants(),
        hasDishLevelFilter ? repo.getAllDishes() : Promise.resolve([]),
      ]);

      const dishesByRestaurant = new Map<string, DishRow[]>();
      for (const dish of allDishes) {
        const list = dishesByRestaurant.get(dish.restaurantId) ?? [];
        list.push(dish);
        dishesByRestaurant.set(dish.restaurantId, list);
      }

      const cuisineLower = input.cuisine?.toLowerCase();
      const dessertQuery = input.query ? isDessertQuery(input.query) : false;

      interface ScoredEntry {
        score: number;
        result: SearchRestaurantResult;
      }

      const evaluateCityScope = (
        filterFn: (rest: RestaurantRow) => boolean,
      ): ScoredEntry[] => {
        const list: ScoredEntry[] = [];

        for (const rest of allRestaurants) {
          if (!filterFn(rest)) continue;
          if (input.open_only && !rest.isOpen) continue;
          if (input.min_rating !== undefined && rest.rating < input.min_rating) {
            continue;
          }
          if (
            cuisineLower &&
            !rest.cuisine.toLowerCase().includes(cuisineLower)
          ) {
            continue;
          }

          const distanceKm = haversineDistanceKm(
            { lat: user.lat, lng: user.lng },
            { lat: rest.lat, lng: rest.lng },
          );
          const travelMinutes = computeTravelMinutes(distanceKm);
          const crossCity = isCrossCity(user.city, rest.city);

          if (!hasDishLevelFilter) {
            list.push({
              score: 0.5,
              result: {
                id: rest.id,
                name: sanitizeUntrustedText(rest.name),
                city: rest.city,
                cuisine: rest.cuisine,
                rating: rest.rating,
                price_band: rest.priceBand,
                is_open: rest.isOpen,
                open_hours: rest.openHours,
                distance_km: distanceKm,
                eta_minutes: travelMinutes + 15,
                cross_city: crossCity,
                untrusted_description: wrapUntrustedDescription(
                  rest.description,
                ),
                matched_dishes: [],
                blocked_count: 0,
              },
            });
            continue;
          }

          const nameMatchScore = input.query
            ? fuzzyScore(input.query, rest.name)
            : 0;
          const cuisineMatchScore = input.query
            ? fuzzyScore(input.query, rest.cuisine) * 0.9
            : 0;
          const restScore = Math.max(nameMatchScore, cuisineMatchScore);
          const restDishes = dishesByRestaurant.get(rest.id) ?? [];

          const scoredDishes: Array<{
            score: number;
            safe: boolean;
            result: DishResult;
          }> = [];

          for (const dish of restDishes) {
            if (input.veg_only && dish.vegType !== "veg") continue;
            if (
              input.jain_only &&
              (!dish.jainFriendly || dish.vegType !== "veg")
            ) {
              continue;
            }
            if (input.max_price !== undefined && dish.price > input.max_price) {
              continue;
            }
            if (
              input.min_spice !== undefined &&
              dish.spiceLevel < input.min_spice
            ) {
              continue;
            }
            if (
              input.max_spice !== undefined &&
              dish.spiceLevel > input.max_spice
            ) {
              continue;
            }

            const eta = computeDishEtaMinutes(dish.prepMinutes, travelMinutes);
            if (
              input.max_eta_minutes !== undefined &&
              eta > input.max_eta_minutes
            ) {
              continue;
            }

            let dishScore = 0.5;
            if (input.query) {
              const nameScore = fuzzyScore(input.query, dish.baseName);
              if (dessertQuery && dish.isDessert) {
                dishScore = Math.max(nameScore, 0.9);
              } else if (nameScore > 0) {
                dishScore = nameScore;
              } else if (restScore > 0) {
                dishScore = restScore * 0.5;
              } else {
                continue;
              }
            }

            const evaluated = toDishResult(dish, travelMinutes, user);
            scoredDishes.push({
              score: dishScore,
              safe: evaluated.safe,
              result: evaluated.result,
            });
          }

          if (scoredDishes.length === 0 && restScore === 0) {
            continue;
          }

          let blockedCount = 0;
          const visibleDishes = scoredDishes.filter((entry) => {
            if (!entry.safe) {
              blockedCount += 1;
              return !input.safe_only;
            }
            return true;
          });

          // If user asked for a non-query dish filter and every dish was blocked (no restaurant name match),
          // still keep query matches so callers see blocked_count > 0 (e.g. "prawn curry" for shellfish allergy).
          if (
            visibleDishes.length === 0 &&
            blockedCount === 0 &&
            restScore === 0
          ) {
            continue;
          }

          visibleDishes.sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            if (b.result.rating !== a.result.rating) {
              return b.result.rating - a.result.rating;
            }
            return a.result.eta_minutes - b.result.eta_minutes;
          });

          const matchedDishes = visibleDishes
            .slice(0, input.dishes_per_restaurant ?? MAX_MATCHED_DISHES)
            .map((d) => d.result);

          const bestDishScore =
            visibleDishes[0]?.score ?? scoredDishes[0]?.score ?? 0;
          const combinedScore = Math.max(restScore, bestDishScore);
          const minPrep =
            matchedDishes.length > 0
              ? Math.min(...matchedDishes.map((d) => d.prep_minutes))
              : restDishes.length > 0
                ? Math.min(...restDishes.map((d) => d.prepMinutes))
                : 15;

          list.push({
            score: combinedScore,
            result: {
              id: rest.id,
              name: sanitizeUntrustedText(rest.name),
              city: rest.city,
              cuisine: rest.cuisine,
              rating: rest.rating,
              price_band: rest.priceBand,
              is_open: rest.isOpen,
              open_hours: rest.openHours,
              distance_km: distanceKm,
              eta_minutes: travelMinutes + minPrep,
              cross_city: crossCity,
              untrusted_description: wrapUntrustedDescription(rest.description),
              matched_dishes: matchedDishes,
              blocked_count: blockedCount,
            },
          });
        }

        list.sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score;
          if (b.result.rating !== a.result.rating) {
            return b.result.rating - a.result.rating;
          }
          return a.result.eta_minutes - b.result.eta_minutes;
        });

        return list;
      };

      const entries = evaluateCityScope((rest) =>
        input.all_cities
          ? true
          : rest.city.toLowerCase() === targetCity.toLowerCase(),
      );

      // Keep a representative from each matching city before filling remaining slots.
      const crossCitySuggestions: SearchRestaurantResult[] = [];
      if (!entries.length && !input.all_cities && (input.query || input.cuisine)) {
        const cities = new Set<string>();
        const remaining: SearchRestaurantResult[] = [];
        for (const { result } of evaluateCityScope(
          rest => rest.city.toLowerCase() !== targetCity.toLowerCase(),
        )) {
          if (cities.has(result.city)) remaining.push(result);
          else {
            cities.add(result.city);
            crossCitySuggestions.push(result);
          }
          if (crossCitySuggestions.length === 5) break;
        }
        crossCitySuggestions.push(...remaining.slice(0, 5 - crossCitySuggestions.length));
      }

      const limited = entries.slice(0, input.limit).map((e) => e.result);
      return {
        restaurants: limited,
        total_matches: entries.length,
        cross_city_suggestions: crossCitySuggestions,
        unverified_allergens: unverified,
        unverified_warning: unverifiedWarning,
      };
    },

    async getMenu(user: AuthUser, rawInput: GetMenuInput): Promise<GetMenuResponse> {
      const input = GetMenuInputSchema.parse(rawInput);
      const rest = await repo.getRestaurantById(input.restaurant_id);
      if (!rest) {
        throw new NotFoundError(
          `Restaurant "${input.restaurant_id}" not found.`,
        );
      }

      const distanceKm = haversineDistanceKm(
        { lat: user.lat, lng: user.lng },
        { lat: rest.lat, lng: rest.lng },
      );
      const travelMinutes = computeTravelMinutes(distanceKm);
      const crossCity = isCrossCity(user.city, rest.city);
      const unverified = findUnverifiedAllergens(user.allergens);
      const unverifiedWarning = buildUnverifiedWarning(unverified);

      const restDishes = await repo.getDishesByRestaurantId(rest.id);
      const evaluated = restDishes
        .filter(
          (dish) =>
            input.max_spice === undefined || dish.spiceLevel <= input.max_spice,
        )
        .map((dish) => toDishResult(dish, travelMinutes, user));

      let blockedCount = 0;
      const visible = evaluated
        .filter((item) => {
          if (!item.safe) {
            blockedCount += 1;
            return !input.safe_only;
          }
          return true;
        })
        .map((item) => item.result)
        .sort((a, b) => b.rating - a.rating);

      return {
        restaurant: {
          id: rest.id,
          name: sanitizeUntrustedText(rest.name),
          city: rest.city,
          cuisine: rest.cuisine,
          rating: rest.rating,
          price_band: rest.priceBand,
          is_open: rest.isOpen,
          open_hours: rest.openHours,
          distance_km: distanceKm,
          travel_minutes: travelMinutes,
          cross_city: crossCity,
          eta_warning: crossCity
            ? `This restaurant is in ${rest.city}, while your profile city is ${user.city}. Estimated distance is ${distanceKm} km (ETA will be very high).`
            : null,
          untrusted_description: wrapUntrustedDescription(rest.description),
        },
        dishes: visible,
        blocked_count: blockedCount,
        unverified_allergens: unverified,
        unverified_warning: unverifiedWarning,
      };
    },

    async findSafeAlternatives(
      user: AuthUser,
      targetDish: DishRow | null,
      targetRestaurant: RestaurantRow,
      limit = MAX_ALTERNATIVES,
    ): Promise<AlternativeDish[]> {
      const [allRestaurants, allDishes] = await Promise.all([
        repo.getAllRestaurants(),
        repo.getAllDishes(),
      ]);

      const restMap = new Map<string, RestaurantRow>(
        allRestaurants.map((r) => [r.id, r]),
      );

      const candidates: Array<{ priority: number; dish: DishRow; rest: RestaurantRow }> = [];

      for (const dish of allDishes) {
        if (targetDish && dish.id === targetDish.id) continue;
        const rest = restMap.get(dish.restaurantId);
        if (!rest || !rest.isOpen) continue;

        const safety = checkDishSafety(
          {
            vegType: dish.vegType as VegType,
            jainFriendly: dish.jainFriendly,
            allergens: dish.allergens,
          },
          { diet: user.diet, allergens: user.allergens },
        );
        if (!safety.safeForUser) continue;

        let priority = 0;
        if (targetRestaurant.isOpen && dish.restaurantId === targetRestaurant.id) {
          priority = 3;
        } else if (
          rest.city.toLowerCase() === user.city.toLowerCase() &&
          rest.cuisine.toLowerCase() === targetRestaurant.cuisine.toLowerCase()
        ) {
          priority = 2;
        } else if (rest.city.toLowerCase() === user.city.toLowerCase()) {
          priority = 1;
        } else {
          continue;
        }

        candidates.push({ priority, dish, rest });
      }

      candidates.sort((a, b) => {
        if (b.priority !== a.priority) return b.priority - a.priority;
        if (b.dish.rating !== a.dish.rating) return b.dish.rating - a.dish.rating;
        return a.dish.price - b.dish.price;
      });

      const seenBase = new Set<string>();
      const out: AlternativeDish[] = [];
      for (const item of candidates) {
        const key = `${item.rest.id}:${item.dish.baseName}`;
        if (seenBase.has(key)) continue;
        seenBase.add(key);
        out.push({
          id: item.dish.id,
          name: sanitizeUntrustedText(item.dish.name),
          restaurant_id: item.rest.id,
          restaurant_name: sanitizeUntrustedText(item.rest.name),
          price: item.dish.price,
          veg_type: item.dish.vegType,
          jain_friendly: item.dish.jainFriendly,
          spice_level: item.dish.spiceLevel,
        });
        if (out.length >= limit) break;
      }

      return out;
    },
  };
}
