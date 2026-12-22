import crypto from "node:crypto";
import { HIGH_VALUE_THRESHOLD_INR, PRICING_NOTE } from "../constants.js";

export interface PricedCartLine {
  dishId: string;
  quantity: number;
  unitPrice: number;
}

export interface PricingSummary {
  subtotal: number;
  deliveryFee: 0;
  tax: 0;
  total: number;
  pricingNote: string;
  requiresHighValueConfirm: boolean;
}

export interface CartHashInput {
  userId: string;
  restaurantId: string;
  lines: readonly PricedCartLine[];
  total: number;
  deliveryAddress: string;
}

export function calculatePricing(
  lines: readonly PricedCartLine[],
): PricingSummary {
  let subtotal = 0;
  for (const line of lines) {
    if (!Number.isSafeInteger(line.unitPrice) || line.unitPrice <= 0) {
      throw new Error(`Invalid unitPrice for dish ${line.dishId}`);
    }
    if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) {
      throw new Error(`Invalid quantity for dish ${line.dishId}`);
    }
    subtotal += line.unitPrice * line.quantity;
    if (!Number.isSafeInteger(subtotal)) {
      throw new Error("Cart subtotal exceeds safe integer bounds");
    }
  }

  return {
    subtotal,
    deliveryFee: 0,
    tax: 0,
    total: subtotal,
    pricingNote: PRICING_NOTE,
    requiresHighValueConfirm: subtotal > HIGH_VALUE_THRESHOLD_INR,
  };
}

export function computeCartHash(input: CartHashInput): string {
  const sortedItems = [...input.lines]
    .sort((a, b) => {
      if (a.dishId !== b.dishId) {
        return a.dishId.localeCompare(b.dishId);
      }
      if (a.quantity !== b.quantity) {
        return a.quantity - b.quantity;
      }
      return a.unitPrice - b.unitPrice;
    })
    .map((line) => [line.dishId, line.quantity, line.unitPrice] as const);

  // JSON array/object encoding prevents delimiter-collision bugs (e.g. colons inside address).
  const canonical = JSON.stringify({
    userId: input.userId,
    restaurantId: input.restaurantId,
    items: sortedItems,
    total: input.total,
    deliveryAddress: input.deliveryAddress.trim(),
  });

  return crypto.createHash("sha256").update(canonical).digest("hex");
}

export function exceedsBudget(
  total: number,
  budget: number | null | undefined,
): boolean {
  if (!Number.isFinite(total)) {
    throw new Error("Invalid total amount");
  }
  if (budget === null || budget === undefined) {
    return false;
  }
  if (!Number.isFinite(budget) || budget <= 0) {
    throw new Error("Invalid budget value");
  }
  return total > budget;
}
