import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { getDb } from "@/db/client";
import { cartItems, carts, orderConfirmations, orderEvents, orderItems, orders } from "@/db/schema";
import { recordGuardEvent } from "@/guard/audit";
import { reconfirmReasons, type ReconfirmReason } from "@/guard/policy";
import { config } from "@/lib/config";
import { AppError } from "@/lib/errors";
import { newConfirmationId, newOrderId } from "@/lib/ids";
import { cartHash, resolveCart, toCartView, type CartLine, type ResolvedCart } from "./cart";
import { advanceOrder, buildSchedule, CANCELLABLE, LIFECYCLE, minutesRemaining, scheduleInstant } from "./simulator";
import type { OrderStatus, Profile } from "./types";
import { addressLabel } from "./views";

export interface PreviewView {
  /** Pass this to place_order. It is the only thing that can place this order. */
  confirmation_id: string;
  expires_at: string;
  expires_in_seconds: number;
  restaurant: { restaurant_id: string; name: string };
  items: CartLine[];
  subtotal: number;
  delivery_fee: number;
  total: number;
  eta_minutes: number;
  delivery_address: string;
  budget: { limit: number | null; over_budget: boolean };
  requires_second_confirmation: boolean;
  second_confirmation_reasons: string[];
  /** Ready-to-show text for the user. */
  summary: string;
  next_step: string;
}

export interface OrderView {
  order_id: string;
  status: OrderStatus;
  restaurant: { restaurant_id: string; name: string };
  items: Array<{ dish_id: string; name: string; quantity: number; unit_price: number; line_total: number }>;
  total: number;
  delivery_address: string;
  placed_at: string;
  eta_minutes: number;
  minutes_remaining: number;
  can_cancel: boolean;
  timeline: Array<{ status: OrderStatus; at: string; reached: boolean }>;
  simulation: { speed: number; note: string };
}

const rupees = (n: number) => `Rs ${n.toLocaleString("en-IN")}`;

function reasonText(reason: ReconfirmReason, total: number, budget: number | null): string {
  return reason === "HIGH_VALUE"
    ? `The total ${rupees(total)} is above ${rupees(config.highValueThreshold)}.`
    : `The total ${rupees(total)} is above the ${rupees(budget ?? 0)} budget.`;
}

function assertOrderable(cart: ResolvedCart): asserts cart is ResolvedCart & { restaurant: NonNullable<ResolvedCart["restaurant"]> } {
  if (cart.lines.length === 0 || !cart.restaurant) {
    throw new AppError("CART_EMPTY", "The cart is empty. Add at least one dish with add_to_cart before previewing an order.");
  }
  if (cart.issues.length > 0) {
    const first = cart.issues[0];
    throw new AppError(first.code, `This cart cannot be ordered: ${cart.issues.map((i) => i.message).join(" ")}`, {
      hint: "Remove or replace the affected items, then preview again.",
    });
  }
}

/**
 * Step 1 of ordering. Freezes what the user is about to be shown (items, prices, address)
 * into a confirmation record and returns its id. Nothing is ordered here.
 */
export async function previewOrder(profile: Profile, options: { maxTotal?: number | null } = {}, now: Date = new Date()): Promise<PreviewView> {
  const db = await getDb();
  const cart = await resolveCart(db, profile, now);
  assertOrderable(cart);

  const budget = options.maxTotal ?? profile.budget;
  const reasons = reconfirmReasons(cart.total, budget, config.highValueThreshold);
  const id = newConfirmationId();
  const expiresAt = new Date(now.getTime() + config.confirmationTtlSeconds * 1000);
  await db.insert(orderConfirmations).values({
    id,
    userId: profile.userId,
    cartHash: cartHash(profile, cart),
    total: cart.total,
    budgetLimit: budget,
    reconfirmReasons: reasons,
    createdAt: now,
    expiresAt,
  });

  const view = toCartView(profile, cart, budget, now);
  const eta = cart.prepMinutes + cart.travelMinutes;
  const lines = view.items.map((i) => `${i.quantity} x ${i.name} (${rupees(i.line_total)})`).join(", ");
  const reasonTexts = reasons.map((r) => reasonText(r, cart.total, budget));
  return {
    confirmation_id: id,
    expires_at: expiresAt.toISOString(),
    expires_in_seconds: config.confirmationTtlSeconds,
    restaurant: { restaurant_id: cart.restaurant.id, name: cart.restaurant.name },
    items: view.items,
    subtotal: cart.total,
    delivery_fee: 0,
    total: cart.total,
    eta_minutes: eta,
    delivery_address: view.delivery_address,
    budget: { limit: budget, over_budget: budget !== null && cart.total > budget },
    requires_second_confirmation: reasons.length > 0,
    second_confirmation_reasons: reasonTexts,
    summary: `${lines} from ${cart.restaurant.name}. Total ${rupees(cart.total)}, arriving in about ${eta} minutes at ${view.delivery_address}.`,
    next_step:
      reasons.length > 0
        ? `Show this summary and ask the user to confirm. ${reasonTexts.join(" ")} place_order will ask for a second explicit confirmation of the amount before it goes through.`
        : "Show this summary to the user and wait for an explicit yes. Only then call place_order with this confirmation_id.",
  };
}

/**
 * Step 2 of ordering. Succeeds only with a confirmation id that preview_order issued to
 * this same user, that has not expired or been used, and whose frozen cart still matches
 * the live cart. Orders above Rs 2,000 or over budget are refused once (the "ask again")
 * and go through only on a second call that carries `reconfirmed: true`.
 */
export async function placeOrder(profile: Profile, confirmationId: string | null | undefined, options: { reconfirmed?: boolean } = {}, now: Date = new Date()): Promise<OrderView> {
  const reject = async (code: "CONFIRMATION_REQUIRED" | "CONFIRMATION_INVALID" | "CONFIRMATION_EXPIRED" | "CONFIRMATION_USED" | "CART_CHANGED", message: string, details: Record<string, unknown> = {}) => {
    await recordGuardEvent(profile.userId, "CONFIRMATION_REJECTED", { code });
    return new AppError(code, message, { hint: "Call preview_order, show the user the summary, and use the confirmation_id it returns.", ...details });
  };

  if (typeof confirmationId !== "string" || confirmationId.trim() === "") {
    throw await reject("CONFIRMATION_REQUIRED", "place_order needs the confirmation_id returned by preview_order. No order was placed.");
  }
  const db = await getDb();
  // Scoped to the caller: someone else's confirmation id is indistinguishable from one that never existed.
  const [confirmation] = await db
    .select()
    .from(orderConfirmations)
    .where(and(eq(orderConfirmations.id, confirmationId.trim()), eq(orderConfirmations.userId, profile.userId)));
  if (!confirmation) throw await reject("CONFIRMATION_INVALID", "That confirmation_id is not valid for this user. No order was placed.");
  if (confirmation.usedAt) {
    throw await reject("CONFIRMATION_USED", "That confirmation_id has already been used. No second order was placed.", { order_id: confirmation.orderId });
  }
  if (confirmation.expiresAt.getTime() <= now.getTime()) {
    throw await reject("CONFIRMATION_EXPIRED", "That confirmation_id has expired. No order was placed.");
  }

  const cart = await resolveCart(db, profile, now);
  if (cart.lines.length === 0 || cartHash(profile, cart) !== confirmation.cartHash) {
    throw await reject("CART_CHANGED", "The cart or delivery address changed after the preview, so that confirmation no longer matches. No order was placed.");
  }
  assertOrderable(cart);

  const reasons = confirmation.reconfirmReasons as ReconfirmReason[];
  if (reasons.length > 0) {
    const firstAttempt = confirmation.challengedAt === null;
    if (firstAttempt) await db.update(orderConfirmations).set({ challengedAt: now }).where(eq(orderConfirmations.id, confirmation.id));
    if (firstAttempt || options.reconfirmed !== true) {
      await recordGuardEvent(profile.userId, "RECONFIRMATION_REQUIRED", { total: confirmation.total, reasons });
      throw new AppError(
        "RECONFIRMATION_REQUIRED",
        `No order was placed yet. ${reasons.map((r) => reasonText(r, confirmation.total, confirmation.budgetLimit)).join(" ")} Ask the user to confirm the amount ${rupees(confirmation.total)} once more.`,
        {
          total: confirmation.total,
          budget_limit: confirmation.budgetLimit,
          reasons,
          hint: "After the user explicitly agrees to this amount, call place_order again with the same confirmation_id and reconfirmed=true.",
        },
      );
    }
  }

  const orderId = newOrderId();
  const schedule = buildSchedule(now, cart.prepMinutes, cart.travelMinutes);
  await db.transaction(async (tx) => {
    // Atomic single-use claim: of two concurrent calls with the same id, exactly one gets a row back.
    const claimed = await tx
      .update(orderConfirmations)
      .set({ usedAt: now, orderId })
      .where(and(eq(orderConfirmations.id, confirmation.id), isNull(orderConfirmations.usedAt)))
      .returning({ id: orderConfirmations.id });
    if (claimed.length === 0) throw new AppError("CONFIRMATION_USED", "That confirmation_id has already been used. No second order was placed.");

    await tx.insert(orders).values({
      id: orderId,
      userId: profile.userId,
      restaurantId: cart.restaurant.id,
      restaurantName: cart.restaurant.name,
      status: "PLACED",
      total: cart.total,
      prepMinutes: cart.prepMinutes,
      travelMinutes: cart.travelMinutes,
      etaMinutes: cart.prepMinutes + cart.travelMinutes,
      deliveryAddress: addressLabel(profile),
      confirmationId: confirmation.id,
      ...schedule,
    });
    await tx.insert(orderItems).values(cart.lines.map((l) => ({ orderId, dishId: l.dish.id, name: l.dish.name, quantity: l.quantity, unitPrice: l.dish.price })));
    await tx.insert(orderEvents).values({ orderId, status: "PLACED", at: now });
    await tx.delete(cartItems).where(eq(cartItems.userId, profile.userId));
    await tx.update(carts).set({ restaurantId: null, updatedAt: now }).where(eq(carts.userId, profile.userId));
  });

  return getOrder(profile.userId, orderId, now);
}

type OrderRow = typeof orders.$inferSelect;

async function toOrderView(row: OrderRow, now: Date): Promise<OrderView> {
  const db = await getDb();
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, row.id));
  const status = row.status as OrderStatus;
  const reachedIndex = status === "CANCELLED" ? -1 : LIFECYCLE.indexOf(status);
  const timeline: OrderView["timeline"] = LIFECYCLE.map((step, index) => ({
    status: step,
    at: scheduleInstant(row, step).toISOString(),
    reached: status === "CANCELLED" ? scheduleInstant(row, step).getTime() <= (row.cancelledAt?.getTime() ?? 0) : index <= reachedIndex,
  }));
  if (status === "CANCELLED" && row.cancelledAt) timeline.push({ status: "CANCELLED", at: row.cancelledAt.toISOString(), reached: true });
  return {
    order_id: row.id,
    status,
    restaurant: { restaurant_id: row.restaurantId, name: row.restaurantName },
    items: items.map((i) => ({ dish_id: i.dishId, name: i.name, quantity: i.quantity, unit_price: i.unitPrice, line_total: i.unitPrice * i.quantity })),
    total: row.total,
    delivery_address: row.deliveryAddress,
    placed_at: row.placedAt.toISOString(),
    eta_minutes: row.etaMinutes,
    minutes_remaining: minutesRemaining(row, now),
    can_cancel: CANCELLABLE.includes(status),
    timeline,
    simulation: { speed: config.simSpeed, note: `Simulated kitchen and rider: one delivery minute passes every ${Math.round(60 / config.simSpeed)} real seconds.` },
  };
}

/** One order of this user's, brought up to date by the simulator. Without an id: their latest order. */
export async function getOrder(userId: string, orderId: string | null | undefined, now: Date = new Date()): Promise<OrderView> {
  const db = await getDb();
  const wanted = orderId?.trim().toUpperCase();
  const [row] = wanted
    ? await db.select().from(orders).where(and(eq(orders.id, wanted), eq(orders.userId, userId)))
    : await db.select().from(orders).where(eq(orders.userId, userId)).orderBy(desc(orders.placedAt)).limit(1);
  if (!row) {
    throw new AppError("NOT_FOUND", wanted ? `No order ${wanted} on this account.` : "This account has no orders yet.");
  }
  return toOrderView(await advanceOrder(db, row, now), now);
}

export async function cancelOrder(userId: string, orderId: string, now: Date = new Date()): Promise<OrderView> {
  const db = await getDb();
  const current = await getOrder(userId, orderId, now); // advances the simulator first, so the check uses the true status
  if (!current.can_cancel) {
    throw new AppError(
      "NOT_CANCELLABLE",
      current.status === "CANCELLED"
        ? `Order ${current.order_id} is already cancelled.`
        : `Order ${current.order_id} is ${current.status.replaceAll("_", " ").toLowerCase()} and can no longer be cancelled.`,
      { status: current.status },
    );
  }
  const cancelled = await db
    .update(orders)
    .set({ status: "CANCELLED", cancelledAt: now })
    .where(and(eq(orders.id, current.order_id), eq(orders.userId, userId), inArray(orders.status, CANCELLABLE)))
    .returning();
  if (cancelled.length === 0) {
    throw new AppError("NOT_CANCELLABLE", `Order ${current.order_id} moved on while cancelling and can no longer be cancelled.`);
  }
  await db.insert(orderEvents).values({ orderId: current.order_id, status: "CANCELLED", at: now }).onConflictDoNothing();
  return toOrderView(cancelled[0], now);
}

export async function listOrders(userId: string, limit = 10, now: Date = new Date()): Promise<OrderView[]> {
  const db = await getDb();
  const rows = await db.select().from(orders).where(eq(orders.userId, userId)).orderBy(desc(orders.placedAt)).limit(Math.min(Math.max(limit, 1), 25));
  const views: OrderView[] = [];
  for (const row of rows) views.push(await toOrderView(await advanceOrder(db, row, now), now));
  return views;
}
