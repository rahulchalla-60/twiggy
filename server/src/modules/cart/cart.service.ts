import type { VegType } from "../../constants.js";
import {
  AllergenConflictError,
  DietViolationError,
  NotFoundError,
  RestaurantClosedError,
} from "../../errors.js";
import {
  checkDishSafety,
  findUnverifiedAllergens,
} from "../../guardrails/allergen.js";
import {
  computeCartEtaMinutes,
  computeTravelMinutes,
  haversineDistanceKm,
  isCrossCity,
} from "../../guardrails/eta.js";
import { calculatePricing, exceedsBudget } from "../../guardrails/pricing.js";
import { sanitizeUntrustedText } from "../../guardrails/sanitize.js";
import { AddToCartInputSchema, type AddToCartInput } from "../../schemas.js";
import type { AuthUser } from "../auth/auth.repo.js";
import type { CatalogRepository } from "../catalog/catalog.repo.js";
import type { CatalogService } from "../catalog/catalog.service.js";
import type { CartRepository } from "./cart.repo.js";

export interface CartLineView {
  dish_id: string;
  dish_name: string;
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
  veg_type: VegType;
  jain_friendly: boolean;
  allergens: string[];
  safe_for_user: boolean;
  blocked_reason: string | null;
}

export interface CartView {
  restaurant: {
    id: string;
    name: string;
    city: string;
    is_open: boolean;
    distance_km: number;
    travel_minutes: number;
    cross_city: boolean;
    eta_warning: string | null;
  } | null;
  lines: CartLineView[];
  subtotal: number;
  delivery_fee: 0;
  tax: 0;
  total: number;
  pricing_note: string;
  eta_minutes: number;
  budget: number | null;
  exceeds_budget: boolean;
  requires_high_value_confirm: boolean;
  unverified_allergens: string[];
  unverified_warning: string | null;
}

export interface CartService {
  addToCart(user: AuthUser, input: AddToCartInput): Promise<CartView>;
  viewCart(user: AuthUser): Promise<CartView>;
}

function buildUnverifiedWarning(unverified: string[]): string | null {
  if (unverified.length === 0) return null;
  return `Cannot verify allergen(s) against catalog tags: ${unverified.join(", ")}. Confirm ingredients directly before ordering.`;
}

export function createCartService(
  cartRepo: CartRepository,
  catalogRepo: CatalogRepository,
  catalogService: CatalogService,
): CartService {
  async function buildCartView(user: AuthUser): Promise<CartView> {
    const unverified = findUnverifiedAllergens(user.allergens);
    const unverifiedWarning = buildUnverifiedWarning(unverified);
    const cart = await cartRepo.getCartWithItems(user.id);

    if (!cart || cart.items.length === 0) {
      const emptyPricing = calculatePricing([]);
      return {
        restaurant: null,
        lines: [],
        subtotal: emptyPricing.subtotal,
        delivery_fee: 0,
        tax: 0,
        total: emptyPricing.total,
        pricing_note: emptyPricing.pricingNote,
        eta_minutes: 0,
        budget: user.budget,
        exceeds_budget: false,
        requires_high_value_confirm: false,
        unverified_allergens: unverified,
        unverified_warning: unverifiedWarning,
      };
    }

    const distanceKm = haversineDistanceKm(
      { lat: user.lat, lng: user.lng },
      { lat: cart.restaurant.lat, lng: cart.restaurant.lng },
    );
    const travelMinutes = computeTravelMinutes(distanceKm);
    const crossCity = isCrossCity(user.city, cart.restaurant.city);

    const lines: CartLineView[] = cart.items.map(({ dish, quantity }) => {
      const safety = checkDishSafety(
        {
          vegType: dish.vegType as VegType,
          jainFriendly: dish.jainFriendly,
          allergens: dish.allergens,
        },
        { diet: user.diet, allergens: user.allergens },
      );

      return {
        dish_id: dish.id,
        dish_name: sanitizeUntrustedText(dish.name),
        unit_price: dish.price,
        quantity,
        line_total: dish.price * quantity,
        prep_minutes: dish.prepMinutes,
        veg_type: dish.vegType as VegType,
        jain_friendly: dish.jainFriendly,
        allergens: dish.allergens,
        safe_for_user: safety.safeForUser,
        blocked_reason: safety.blockedReason,
      };
    });

    const pricing = calculatePricing(
      lines.map((l) => ({
        dishId: l.dish_id,
        quantity: l.quantity,
        unitPrice: l.unit_price,
      })),
    );
    const etaMinutes = computeCartEtaMinutes(
      lines.map((l) => l.prep_minutes),
      travelMinutes,
    );

    return {
      restaurant: {
        id: cart.restaurant.id,
        name: sanitizeUntrustedText(cart.restaurant.name),
        city: cart.restaurant.city,
        is_open: cart.restaurant.isOpen,
        distance_km: distanceKm,
        travel_minutes: travelMinutes,
        cross_city: crossCity,
        eta_warning: crossCity
          ? `This restaurant is in ${cart.restaurant.city}, while your profile city is ${user.city}. Estimated distance is ${distanceKm} km.`
          : null,
      },
      lines,
      subtotal: pricing.subtotal,
      delivery_fee: 0,
      tax: 0,
      total: pricing.total,
      pricing_note: pricing.pricingNote,
      eta_minutes: etaMinutes,
      budget: user.budget,
      exceeds_budget: exceedsBudget(pricing.total, user.budget),
      requires_high_value_confirm: pricing.requiresHighValueConfirm,
      unverified_allergens: unverified,
      unverified_warning: unverifiedWarning,
    };
  }

  return {
    async addToCart(
      user: AuthUser,
      rawInput: AddToCartInput,
    ): Promise<CartView> {
      const input = AddToCartInputSchema.parse(rawInput);

      // Guardrail #14: removal ALWAYS runs before open/diet/allergen checks.
      if (input.quantity === 0) {
        await cartRepo.removeItem(user.id, input.dish_id);
        return buildCartView(user);
      }

      const found = await catalogRepo.getDishWithRestaurant(input.dish_id);
      if (!found) {
        throw new NotFoundError(`Dish "${input.dish_id}" not found.`);
      }

      const { dish, restaurant } = found;

      if (!restaurant.isOpen) {
        const alternatives = await catalogService.findSafeAlternatives(
          user,
          dish,
          restaurant,
        );
        throw new RestaurantClosedError(
          `Restaurant "${restaurant.name}" (${restaurant.id}) is currently closed and cannot accept orders.`,
          alternatives,
        );
      }

      const safety = checkDishSafety(
        {
          vegType: dish.vegType as VegType,
          jainFriendly: dish.jainFriendly,
          allergens: dish.allergens,
        },
        { diet: user.diet, allergens: user.allergens },
      );

      if (!safety.safeForUser) {
        const alternatives = await catalogService.findSafeAlternatives(
          user,
          dish,
          restaurant,
        );
        if (safety.allergenConflicts.length > 0) {
          throw new AllergenConflictError(
            `"${dish.name}" blocked: ${safety.blockedReason}`,
            alternatives,
          );
        }
        throw new DietViolationError(
          `"${dish.name}" blocked: ${safety.blockedReason}`,
          alternatives,
        );
      }

      await cartRepo.upsertItem(
        user.id,
        restaurant.id,
        dish.id,
        input.quantity,
        input.mode,
        input.replace_cart,
      );

      return buildCartView(user);
    },

    viewCart: buildCartView,
  };
}
