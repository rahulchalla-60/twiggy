import { HIGH_VALUE_THRESHOLD_INR } from "./constants.js";

export const ERROR_CODES = [
  "DIET_VIOLATION",
  "ALLERGEN_CONFLICT",
  "RESTAURANT_CLOSED",
  "CART_RESTAURANT_MISMATCH",
  "EMPTY_CART",
  "CONFIRMATION_NOT_FOUND",
  "CONFIRMATION_EXPIRED",
  "CONFIRMATION_USED",
  "CART_CHANGED",
  "HIGH_VALUE_CONFIRMATION_REQUIRED",
  "INVALID_CONFIRMATION_STATE",
  "CANCEL_NOT_ALLOWED",
  "NOT_FOUND",
  "UNAUTHORIZED",
  "VALIDATION_ERROR",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface AlternativeDish {
  id: string;
  name: string;
  restaurant_id: string;
  restaurant_name: string;
  price: number;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
}

export interface SerializedDomainError {
  code: ErrorCode;
  message: string;
  alternatives?: AlternativeDish[];
}

export class DomainError extends Error {
  public readonly code: ErrorCode;
  public readonly httpStatus: number;
  public readonly alternatives?: AlternativeDish[];

  constructor(
    code: ErrorCode,
    message: string,
    httpStatus: number,
    alternatives?: AlternativeDish[],
  ) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.httpStatus = httpStatus;
    this.alternatives = alternatives;
  }

  public toPayload(): SerializedDomainError {
    const payload: SerializedDomainError = {
      code: this.code,
      message: this.message,
    };
    if (this.alternatives && this.alternatives.length > 0) {
      payload.alternatives = this.alternatives;
    }
    return payload;
  }
}

export class DietViolationError extends DomainError {
  constructor(message: string, alternatives?: AlternativeDish[]) {
    super("DIET_VIOLATION", message, 422, alternatives);
  }
}

export class AllergenConflictError extends DomainError {
  constructor(message: string, alternatives?: AlternativeDish[]) {
    super("ALLERGEN_CONFLICT", message, 422, alternatives);
  }
}

export class RestaurantClosedError extends DomainError {
  constructor(message: string, alternatives?: AlternativeDish[]) {
    super("RESTAURANT_CLOSED", message, 409, alternatives);
  }
}

export class CartRestaurantMismatchError extends DomainError {
  constructor(message: string) {
    super("CART_RESTAURANT_MISMATCH", message, 409);
  }
}

export class EmptyCartError extends DomainError {
  constructor(message = "Your cart is empty.") {
    super("EMPTY_CART", message, 400);
  }
}

export class ConfirmationNotFoundError extends DomainError {
  constructor(message = "Confirmation not found.") {
    super("CONFIRMATION_NOT_FOUND", message, 404);
  }
}

export class ConfirmationExpiredError extends DomainError {
  constructor(
    message = "Confirmation has expired. Please preview your order again.",
  ) {
    super("CONFIRMATION_EXPIRED", message, 410);
  }
}

export class ConfirmationUsedError extends DomainError {
  constructor(message = "Confirmation has already been used.") {
    super("CONFIRMATION_USED", message, 409);
  }
}

export class CartChangedError extends DomainError {
  constructor(
    message = "Your cart or delivery address changed since the preview. Please preview your order again.",
  ) {
    super("CART_CHANGED", message, 409);
  }
}

export class HighValueConfirmationRequiredError extends DomainError {
  constructor(
    message = `Orders above ₹${HIGH_VALUE_THRESHOLD_INR.toLocaleString("en-IN")} require a second confirmation step via preview_order(confirm_high_value_for).`,
  ) {
    super("HIGH_VALUE_CONFIRMATION_REQUIRED", message, 409);
  }
}

export class InvalidConfirmationStateError extends DomainError {
  constructor(message = "Confirmation is not in a valid state for this step.") {
    super("INVALID_CONFIRMATION_STATE", message, 409);
  }
}

export class CancelNotAllowedError extends DomainError {
  constructor(message: string) {
    super("CANCEL_NOT_ALLOWED", message, 409);
  }
}

export class NotFoundError extends DomainError {
  constructor(message = "Resource not found.") {
    super("NOT_FOUND", message, 404);
  }
}

export class UnauthorizedError extends DomainError {
  constructor(message = "Authentication required.") {
    super("UNAUTHORIZED", message, 401);
  }
}
