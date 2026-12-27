export type ErrorCode =
  | "INVALID_INPUT"
  | "PROFILE_REQUIRED"
  | "RESTAURANT_NOT_FOUND"
  | "DISH_NOT_FOUND"
  | "ORDER_NOT_FOUND"
  | "WRONG_CITY"
  | "RESTAURANT_CLOSED"
  | "OUTSIDE_HOURS"
  | "DIET_BLOCKED"
  | "ALLERGEN_BLOCKED"
  | "ALLERGEN_UNVERIFIED"
  | "CART_EMPTY"
  | "CART_HAS_OTHER_RESTAURANT"
  | "NOT_IN_CART"
  | "MAX_TOTAL_EXCEEDED"
  | "CONFIRMATION_INVALID"
  | "CONFIRMATION_EXPIRED"
  | "CONFIRMATION_USED"
  | "CONFIRMATION_STALE"
  | "ADDITIONAL_CONFIRMATION_REQUIRED"
  | "ORDER_NOT_CANCELLABLE"
  | "RATE_LIMITED";

/** A refusal that the caller can read and act on. Anything else is a bug and stays generic. */
export class CommerceError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "CommerceError";
  }

  toJSON() {
    return { code: this.code, message: this.message, details: this.details };
  }
}
