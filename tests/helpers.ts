import { createUser, parseProfileInput, type ProfileInput } from "@/auth/users";
import type { Profile } from "@/commerce/types";
import { AppError } from "@/lib/errors";

/** A fresh user in this test file's in-memory database. */
export async function makeUser(input: ProfileInput = {}): Promise<Profile> {
  const columns = parseProfileInput({ diet: "nonveg", allergens: [], city: "Bengaluru", ...input }, { strict: false, requireDiet: true });
  return createUser({ kind: "eval", ...columns });
}

/** Runs `fn` and returns the AppError it throws; fails if it does not throw one. */
export async function appError(fn: () => Promise<unknown>): Promise<AppError> {
  try {
    await fn();
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("Expected an AppError but the call succeeded");
}

export const minutes = (n: number) => n * 60_000;
