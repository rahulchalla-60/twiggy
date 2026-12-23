import type { AppConfig } from "../../config.js";
import { HIGH_VALUE_THRESHOLD_INR, type VegType } from "../../constants.js";
import {
  AllergenConflictError,
  DietViolationError,
  EmptyCartError,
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
import { calculatePricing, computeCartHash } from "../../guardrails/pricing.js";
import { sanitizeUntrustedText } from "../../guardrails/sanitize.js";
import {
  OrderIdInputSchema,
  PlaceOrderInputSchema,
  PreviewOrderInputSchema,
  type OrderIdInput,
  type PlaceOrderInput,
  type PreviewOrderInput,
} from "../../schemas.js";
import type { AuthUser } from "../auth/auth.repo.js";
import type { CartRepository } from "../cart/cart.repo.js";
import type { FullOrderRecord, OrderRepository, OrderRow } from "./order.repo.js";
import type { SimulatorConfig } from "./simulator.js";

export interface PreviewOrderResponse {
  confirmation_id: string;
  status: "ready" | "awaiting_high_value_confirm";
  requires_high_value_confirm: boolean;
  next_step: string | null;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cross_city: boolean;
    eta_warning: string | null;
  };
  lines: Array<{
    dish_id: string;
    dish_name: string;
    unit_price: number;
    quantity: number;
    line_total: number;
  }>;
  subtotal: number;
  delivery_fee: 0;
  tax: 0;
  total: number;
  pricing_note: string;
  delivery_address: string;
  eta_minutes: number;
  expires_at: string;
  unverified_allergens: string[];
  unverified_warning: string | null;
}

export interface OrderResponse {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  confirmation_id: string;
  delivery_address: string;
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total: number;
  eta_minutes: number;
  status: string;
  created_at: string;
  items: Array<{
    dish_id: string;
    dish_name: string;
    unit_price: number;
    quantity: number;
    line_total: number;
  }>;
  timeline: Array<{
    status: string;
    note: string | null;
    occurred_at: string;
  }>;
}

export interface OrderService {
  previewOrder(
    user: AuthUser,
    input: PreviewOrderInput,
  ): Promise<PreviewOrderResponse>;
  placeOrder(user: AuthUser, input: PlaceOrderInput): Promise<OrderResponse>;
  trackOrder(user: AuthUser, input: OrderIdInput): Promise<OrderResponse>;
  cancelOrder(user: AuthUser, input: OrderIdInput): Promise<OrderResponse>;
  listOrders(user: AuthUser): Promise<OrderRow[]>;
}

function buildUnverifiedWarning(unverified: string[]): string | null {
  if (unverified.length === 0) return null;
  return `Cannot verify allergen(s) against catalog tags: ${unverified.join(", ")}. Confirm ingredients directly before ordering.`;
}

function toOrderResponse(record: FullOrderRecord): OrderResponse {
  return {
    id: record.order.id,
    restaurant_id: record.order.restaurantId,
    restaurant_name: record.order.restaurantName,
    confirmation_id: record.order.confirmationId,
    delivery_address: record.order.deliveryAddress,
    subtotal: record.order.subtotalAmount,
    delivery_fee: record.order.deliveryFee,
    tax: record.order.taxAmount,
    total: record.order.totalAmount,
    eta_minutes: record.order.etaMinutes,
    status: record.order.status,
    created_at: record.order.createdAt.toISOString(),
    items: record.items.map((item) => ({
      dish_id: item.dishId,
      dish_name: item.dishName,
      unit_price: item.unitPrice,
      quantity: item.quantity,
      line_total: item.lineTotal,
    })),
    timeline: record.events.map((event) => ({
      status: event.status,
      note: event.note,
      occurred_at: event.occurredAt.toISOString(),
    })),
  };
}

export function createOrderService(
  orderRepo: OrderRepository,
  cartRepo: CartRepository,
  config: Pick<AppConfig, "CONFIRM_TTL_MS"> & SimulatorConfig,
): OrderService {
  return {
    async previewOrder(
      user: AuthUser,
      rawInput: PreviewOrderInput,
    ): Promise<PreviewOrderResponse> {
      const input = PreviewOrderInputSchema.parse(rawInput);
      const cart = await cartRepo.getCartWithItems(user.id);
      if (!cart || cart.items.length === 0) {
        throw new EmptyCartError();
      }

      if (!cart.restaurant.isOpen) {
        throw new RestaurantClosedError(
          `Restaurant "${cart.restaurant.name}" (${cart.restaurant.id}) is currently closed.`,
        );
      }

      for (const { dish } of cart.items) {
        const safety = checkDishSafety(
          {
            vegType: dish.vegType as VegType,
            jainFriendly: dish.jainFriendly,
            allergens: dish.allergens,
          },
          { diet: user.diet, allergens: user.allergens },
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

      const pricing = calculatePricing(
        cart.items.map(({ dish, quantity }) => ({
          dishId: dish.id,
          quantity,
          unitPrice: dish.price,
        })),
      );

      const cartHash = computeCartHash({
        userId: user.id,
        restaurantId: cart.restaurant.id,
        lines: cart.items.map(({ dish, quantity }) => ({
          dishId: dish.id,
          quantity,
          unitPrice: dish.price,
        })),
        total: pricing.total,
        deliveryAddress: user.address,
      });

      const expiresAt = new Date(Date.now() + config.CONFIRM_TTL_MS);
      const distanceKm = haversineDistanceKm(
        { lat: user.lat, lng: user.lng },
        { lat: cart.restaurant.lat, lng: cart.restaurant.lng },
      );
      const travelMinutes = computeTravelMinutes(distanceKm);
      const etaMinutes = computeCartEtaMinutes(
        cart.items.map(({ dish }) => dish.prepMinutes),
        travelMinutes,
      );
      const crossCity = isCrossCity(user.city, cart.restaurant.city);
      const unverified = findUnverifiedAllergens(user.allergens);
      const unverifiedWarning = buildUnverifiedWarning(unverified);

      let confirmation;
      if (input.confirm_high_value_for) {
        confirmation = await orderRepo.upgradeHighValueConfirmation(
          user.id,
          input.confirm_high_value_for,
          cartHash,
          pricing.total,
          cart.restaurant.id,
          expiresAt,
        );
      } else {
        const status = pricing.requiresHighValueConfirm
          ? "awaiting_high_value_confirm"
          : "ready";
        confirmation = await orderRepo.createConfirmation(user.id, {
          restaurantId: cart.restaurant.id,
          cartHash,
          totalAmount: pricing.total,
          status,
          expiresAt,
        });
      }

      const awaitingHighValue =
        confirmation.status === "awaiting_high_value_confirm";

      return {
        confirmation_id: confirmation.id,
        status: awaitingHighValue ? "awaiting_high_value_confirm" : "ready",
        requires_high_value_confirm: awaitingHighValue,
        next_step: awaitingHighValue
          ? `Orders above ₹${HIGH_VALUE_THRESHOLD_INR.toLocaleString("en-IN")} require explicit re-confirmation. Ask the user to confirm this ₹${pricing.total} total, then call preview_order with confirm_high_value_for="${confirmation.id}".`
          : null,
        restaurant: {
          id: cart.restaurant.id,
          name: sanitizeUntrustedText(cart.restaurant.name),
          city: cart.restaurant.city,
          cross_city: crossCity,
          eta_warning: crossCity
            ? `This restaurant is in ${cart.restaurant.city}, while your profile city is ${user.city}. Estimated distance is ${distanceKm} km.`
            : null,
        },
        lines: cart.items.map(({ dish, quantity }) => ({
          dish_id: dish.id,
          dish_name: sanitizeUntrustedText(dish.name),
          unit_price: dish.price,
          quantity,
          line_total: dish.price * quantity,
        })),
        subtotal: pricing.subtotal,
        delivery_fee: 0,
        tax: 0,
        total: pricing.total,
        pricing_note: pricing.pricingNote,
        delivery_address: user.address,
        eta_minutes: etaMinutes,
        expires_at: confirmation.expiresAt.toISOString(),
        unverified_allergens: unverified,
        unverified_warning: unverifiedWarning,
      };
    },

    async placeOrder(
      user: AuthUser,
      rawInput: PlaceOrderInput,
    ): Promise<OrderResponse> {
      const input = PlaceOrderInputSchema.parse(rawInput);
      const record = await orderRepo.placeOrderAtomic(
        user.id,
        input.confirmation_id,
      );
      return toOrderResponse(record);
    },

    async trackOrder(
      user: AuthUser,
      rawInput: OrderIdInput,
    ): Promise<OrderResponse> {
      const input = OrderIdInputSchema.parse(rawInput);
      const record = await orderRepo.advanceAndGetOrder(
        user.id,
        input.order_id,
        config,
      );
      return toOrderResponse(record);
    },

    async cancelOrder(
      user: AuthUser,
      rawInput: OrderIdInput,
    ): Promise<OrderResponse> {
      const input = OrderIdInputSchema.parse(rawInput);
      const record = await orderRepo.cancelOrderAtomic(
        user.id,
        input.order_id,
        config,
      );
      return toOrderResponse(record);
    },

    async listOrders(user: AuthUser): Promise<OrderRow[]> {
      return orderRepo.listOrders(user.id, config);
    },
  };
}
