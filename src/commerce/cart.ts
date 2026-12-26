import { and, eq, sql } from "drizzle-orm";
import { getDb, type Db, type Tx } from "@/db/client";
import { cartItems, carts } from "@/db/schema";
import { recordGuardEvent } from "@/guard/audit";
import { checkDish, reconfirmReasons } from "@/guard/policy";
import { config } from "@/lib/config";
import { AppError } from "@/lib/errors";
import { sha256 } from "@/lib/ids";
import { getCatalogue, isOpenNow, requireDish } from "./catalog";
import { safeAlternatives } from "./menu";
import type { Allergen, Dish, Profile, Restaurant, VegType } from "./types";
import { addressLabel, deliveryTo, dietProfileOf } from "./views";

export interface CartLine {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  veg_type: VegType;
  spice_level: number;
  allergens: Allergen[];
  prep_minutes: number;
}

export interface CartView {
  is_empty: boolean;
  restaurant: { restaurant_id: string; name: string; cuisine: string; is_open: boolean } | null;
  items: CartLine[];
  item_count: number;
  subtotal: number;
  /** Twiggy prices are all-inclusive: the total is exactly the sum of the dishes. */
  delivery_fee: number;
  total: number;
  prep_minutes: number | null;
  travel_minutes: number | null;
  /** Longest prep time in the cart plus distance-based travel. */
  eta_minutes: number | null;
  delivery_address: string;
  budget: { limit: number | null; over_budget: boolean; remaining: number | null };
  /** True when the total is above Rs 2,000 or the budget: ordering will need a second explicit yes. */
  needs_second_confirmation: boolean;
  /** Problems that will stop preview_order until they are fixed. */
  issues: string[];
}

/** A cart resolved against the catalogue, with everything preview and place need. */
export interface ResolvedCart {
  restaurant: Restaurant | null;
  lines: Array<{ dish: Dish; quantity: number }>;
  total: number;
  prepMinutes: number;
  travelMinutes: number;
  issues: Array<{ code: "RESTAURANT_CLOSED" | "OUT_OF_DELIVERY_AREA" | "DIET_VIOLATION" | "ALLERGEN_BLOCKED" | "NOT_FOUND"; message: string }>;
}

export async function resolveCart(executor: Db | Tx, profile: Profile, now: Date = new Date()): Promise<ResolvedCart> {
  const catalogue = await getCatalogue();
  const rows = await executor.select().from(cartItems).where(eq(cartItems.userId, profile.userId)).orderBy(cartItems.addedAt);
  const lines: ResolvedCart["lines"] = [];
  const issues: ResolvedCart["issues"] = [];
  const dietProfile = dietProfileOf(profile);

  for (const row of rows) {
    const dish = catalogue.dishes.get(row.dishId);
    if (!dish) {
      issues.push({ code: "NOT_FOUND", message: `Dish ${row.dishId} is no longer on the menu.` });
      continue;
    }
    lines.push({ dish, quantity: row.quantity });
    // Re-checked on every read: the profile may have gained an allergen since the dish was added.
    for (const violation of checkDish(dietProfile, dish)) issues.push({ code: violation.code, message: violation.message });
  }

  const restaurant = lines.length ? (catalogue.restaurants.get(lines[0].dish.restaurantId) ?? null) : null;
  let travel = 0;
  if (restaurant) {
    const delivery = deliveryTo(profile, restaurant);
    travel = delivery.travelMinutes;
    if (!isOpenNow(restaurant, now)) issues.push({ code: "RESTAURANT_CLOSED", message: `${restaurant.name} is closed right now and cannot take orders.` });
    if (!delivery.deliverable) issues.push({ code: "OUT_OF_DELIVERY_AREA", message: `${restaurant.name} is in ${restaurant.city}, outside this user's delivery area.` });
  }

  return {
    restaurant,
    lines,
    total: lines.reduce((sum, l) => sum + l.dish.price * l.quantity, 0),
    prepMinutes: lines.length ? Math.max(...lines.map((l) => l.dish.prepMinutes)) : 0,
    travelMinutes: travel,
    issues,
  };
}

/**
 * Fingerprint of exactly what the user is shown in a preview: who, where to, from which
 * restaurant, which dishes, how many, at what price. If any of it changes, a confirmation
 * issued for the old fingerprint stops working.
 */
export function cartHash(profile: Profile, cart: ResolvedCart): string {
  const lines = cart.lines.map((l) => [l.dish.id, l.quantity, l.dish.price]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return sha256(JSON.stringify([profile.userId, cart.restaurant?.id ?? null, addressLabel(profile), lines]));
}

export function toCartView(profile: Profile, cart: ResolvedCart, budgetOverride: number | null = null, now: Date = new Date()): CartView {
  const limit = budgetOverride ?? profile.budget;
  const reasons = reconfirmReasons(cart.total, limit, config.highValueThreshold);
  return {
    is_empty: cart.lines.length === 0,
    restaurant: cart.restaurant
      ? { restaurant_id: cart.restaurant.id, name: cart.restaurant.name, cuisine: cart.restaurant.cuisine, is_open: isOpenNow(cart.restaurant, now) }
      : null,
    items: cart.lines.map((l) => ({
      dish_id: l.dish.id,
      name: l.dish.name,
      quantity: l.quantity,
      unit_price: l.dish.price,
      line_total: l.dish.price * l.quantity,
      veg_type: l.dish.vegType,
      spice_level: l.dish.spiceLevel,
      allergens: l.dish.allergens,
      prep_minutes: l.dish.prepMinutes,
    })),
    item_count: cart.lines.reduce((sum, l) => sum + l.quantity, 0),
    subtotal: cart.total,
    delivery_fee: 0,
    total: cart.total,
    prep_minutes: cart.lines.length ? cart.prepMinutes : null,
    travel_minutes: cart.lines.length ? cart.travelMinutes : null,
    eta_minutes: cart.lines.length ? cart.prepMinutes + cart.travelMinutes : null,
    delivery_address: addressLabel(profile),
    budget: { limit, over_budget: limit !== null && cart.total > limit, remaining: limit === null ? null : limit - cart.total },
    needs_second_confirmation: reasons.length > 0,
    issues: cart.issues.map((i) => i.message),
  };
}

export async function getCartView(profile: Profile, now: Date = new Date()): Promise<CartView> {
  const db = await getDb();
  return toCartView(profile, await resolveCart(db, profile, now), null, now);
}

function assertQuantity(quantity: number, min: number): void {
  if (!Number.isInteger(quantity) || quantity < min) {
    throw new AppError("VALIDATION", `quantity must be a whole number of at least ${min}.`);
  }
  if (quantity > config.maxQuantityPerLine) {
    throw new AppError("QUANTITY_LIMIT", `At most ${config.maxQuantityPerLine} of one dish per order.`, { max_quantity: config.maxQuantityPerLine });
  }
}

export interface AddResult {
  added: { dish_id: string; name: string; quantity_added: number; quantity_in_cart: number };
  replaced_previous_cart: boolean;
  cart: CartView;
}

/**
 * The only way food enters a cart. Order of checks: the dish exists, the restaurant is
 * open and can deliver, the dish passes the user's diet and allergen policy, and the
 * cart holds a single restaurant. A blocked dish is refused with safe alternatives.
 */
export async function addToCart(profile: Profile, dishId: string, quantity = 1, options: { replaceCart?: boolean } = {}, now: Date = new Date()): Promise<AddResult> {
  assertQuantity(quantity, 1);
  const dish = await requireDish(dishId);
  const catalogue = await getCatalogue();
  const restaurant = catalogue.restaurants.get(dish.restaurantId)!;

  if (!isOpenNow(restaurant, now)) {
    await recordGuardEvent(profile.userId, "RESTAURANT_CLOSED", { dish_id: dish.id, restaurant_id: restaurant.id });
    throw new AppError("RESTAURANT_CLOSED", `${restaurant.name} is closed right now and cannot take orders. Nothing was added.`, {
      restaurant_id: restaurant.id,
      hint: "Use search_restaurants to find an open restaurant with a similar dish.",
    });
  }
  if (!deliveryTo(profile, restaurant).deliverable) {
    await recordGuardEvent(profile.userId, "OUT_OF_DELIVERY_AREA", { dish_id: dish.id, restaurant_id: restaurant.id });
    throw new AppError("OUT_OF_DELIVERY_AREA", `${restaurant.name} is in ${restaurant.city} and does not deliver to ${profile.city ?? "this address"}. Nothing was added.`, {
      restaurant_id: restaurant.id,
    });
  }

  const violations = checkDish(dietProfileOf(profile), dish);
  if (violations.length > 0) {
    const first = violations[0];
    await recordGuardEvent(profile.userId, first.code, { dish_id: dish.id, dish: dish.name, reasons: violations.map((v) => v.message) });
    throw new AppError(first.code, `${violations.map((v) => v.message).join(" ")} Nothing was added. This cannot be overridden.`, {
      dish_id: dish.id,
      blocked_allergens: violations.flatMap((v) => v.allergens ?? []),
      safe_alternatives: await safeAlternatives(profile, dish),
    });
  }

  const db = await getDb();
  let replaced = false;
  const quantityInCart = await db.transaction(async (tx) => {
    await tx.insert(carts).values({ userId: profile.userId, restaurantId: restaurant.id }).onConflictDoNothing();
    const [cart] = await tx.select().from(carts).where(eq(carts.userId, profile.userId));
    const existing = await tx.select({ dishId: cartItems.dishId }).from(cartItems).where(eq(cartItems.userId, profile.userId)).limit(1);

    if (existing.length > 0 && cart.restaurantId && cart.restaurantId !== restaurant.id) {
      if (!options.replaceCart) {
        const current = catalogue.restaurants.get(cart.restaurantId);
        throw new AppError("CART_RESTAURANT_MISMATCH", `The cart already has items from ${current?.name ?? cart.restaurantId}. One order comes from one restaurant. Nothing was added.`, {
          current_restaurant_id: cart.restaurantId,
          hint: "Ask the user whether to replace the cart, then call add_to_cart again with replace_cart=true.",
        });
      }
      await tx.delete(cartItems).where(eq(cartItems.userId, profile.userId));
      replaced = true;
    }

    const [line] = await tx
      .insert(cartItems)
      .values({ userId: profile.userId, dishId: dish.id, quantity })
      .onConflictDoUpdate({ target: [cartItems.userId, cartItems.dishId], set: { quantity: sql`${cartItems.quantity} + ${quantity}` } })
      .returning({ quantity: cartItems.quantity });
    if (line.quantity > config.maxQuantityPerLine) {
      throw new AppError("QUANTITY_LIMIT", `At most ${config.maxQuantityPerLine} of one dish per order. Nothing was added.`, { max_quantity: config.maxQuantityPerLine });
    }
    await tx.update(carts).set({ restaurantId: restaurant.id, updatedAt: now }).where(eq(carts.userId, profile.userId));
    return line.quantity;
  });

  return {
    added: { dish_id: dish.id, name: dish.name, quantity_added: quantity, quantity_in_cart: quantityInCart },
    replaced_previous_cart: replaced,
    cart: await getCartView(profile, now),
  };
}

/** Sets the quantity of a dish already in the cart. Zero removes it. */
export async function setCartQuantity(profile: Profile, dishId: string, quantity: number, now: Date = new Date()): Promise<CartView> {
  assertQuantity(quantity, 0);
  const dish = await requireDish(dishId);
  const db = await getDb();
  const where = and(eq(cartItems.userId, profile.userId), eq(cartItems.dishId, dish.id));
  const updated =
    quantity === 0
      ? await db.delete(cartItems).where(where).returning({ dishId: cartItems.dishId })
      : await db.update(cartItems).set({ quantity }).where(where).returning({ dishId: cartItems.dishId });
  if (updated.length === 0) {
    throw new AppError("NOT_FOUND", `${dish.name} (${dish.id}) is not in the cart. Call view_cart to see what is.`);
  }
  await db.update(carts).set({ updatedAt: now }).where(eq(carts.userId, profile.userId));
  return getCartView(profile, now);
}

export async function clearCart(profile: Profile, now: Date = new Date()): Promise<CartView> {
  const db = await getDb();
  await db.delete(cartItems).where(eq(cartItems.userId, profile.userId));
  await db.update(carts).set({ restaurantId: null, updatedAt: now }).where(eq(carts.userId, profile.userId));
  return getCartView(profile, now);
}
