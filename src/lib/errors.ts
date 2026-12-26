/**
 * One error type for the whole domain. `code` is machine-readable so that REST clients,
 * MCP clients and Genie can all branch on it; `details` carries structured context such
 * as safe alternatives, so a refusal is never a dead end for the calling agent.
 */
export type ErrorCode =
  | "UNAUTHENTICATED"
  | "VALIDATION"
  | "NOT_FOUND"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "RESTAURANT_CLOSED"
  | "OUT_OF_DELIVERY_AREA"
  | "DIET_VIOLATION"
  | "ALLERGEN_BLOCKED"
  | "CART_RESTAURANT_MISMATCH"
  | "CART_EMPTY"
  | "QUANTITY_LIMIT"
  | "CONFIRMATION_REQUIRED"
  | "CONFIRMATION_INVALID"
  | "CONFIRMATION_EXPIRED"
  | "CONFIRMATION_USED"
  | "CART_CHANGED"
  | "RECONFIRMATION_REQUIRED"
  | "NOT_CANCELLABLE"
  | "INTERNAL";

const STATUS: Record<ErrorCode, number> = {
  UNAUTHENTICATED: 401,
  VALIDATION: 400,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  RESTAURANT_CLOSED: 409,
  OUT_OF_DELIVERY_AREA: 409,
  DIET_VIOLATION: 422,
  ALLERGEN_BLOCKED: 422,
  CART_RESTAURANT_MISMATCH: 409,
  CART_EMPTY: 409,
  QUANTITY_LIMIT: 422,
  CONFIRMATION_REQUIRED: 400,
  CONFIRMATION_INVALID: 403,
  CONFIRMATION_EXPIRED: 410,
  CONFIRMATION_USED: 409,
  CART_CHANGED: 409,
  RECONFIRMATION_REQUIRED: 428,
  NOT_CANCELLABLE: 409,
  INTERNAL: 500,
};

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly details: Record<string, unknown>;
  readonly status: number;

  constructor(code: ErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.details = details;
    this.status = STATUS[code];
  }

  toJSON() {
    return { code: this.code, message: this.message, ...this.details };
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}
