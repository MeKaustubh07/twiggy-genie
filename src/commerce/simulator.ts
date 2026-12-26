import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { orderEvents, orders } from "@/db/schema";
import { config } from "@/lib/config";
import type { OrderStatus } from "./types";

/**
 * Order-status simulator.
 *
 * When an order is placed its whole timetable is fixed: accepted one simulated minute
 * later, cooking from minute two, out for delivery when the slowest dish is ready,
 * delivered after the travel time. Simulated minutes run `SIM_SPEED` times faster than
 * real ones so a demo finishes in minutes.
 *
 * Status is therefore a pure function of (timetable, clock). `advanceOrder` materialises
 * whatever transitions are due into the orders row and the append-only order_events log.
 * It runs on every read and from the SSE tracker, which means no background worker is
 * needed and the lifecycle survives serverless cold starts and restarts.
 */
export interface Schedule {
  placedAt: Date;
  acceptedAt: Date;
  preparingAt: Date;
  outForDeliveryAt: Date;
  deliveredAt: Date;
}

export const LIFECYCLE: OrderStatus[] = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

/** Orders can be cancelled until the rider has picked them up. */
export const CANCELLABLE: OrderStatus[] = ["PLACED", "ACCEPTED", "PREPARING"];

export function buildSchedule(placedAt: Date, prepMinutes: number, travelMinutes: number, simSpeed: number = config.simSpeed): Schedule {
  const at = (simMinutes: number) => new Date(placedAt.getTime() + (simMinutes * 60_000) / simSpeed);
  const prep = Math.max(prepMinutes, 3);
  return {
    placedAt,
    acceptedAt: at(1),
    preparingAt: at(2),
    outForDeliveryAt: at(prep),
    deliveredAt: at(prep + Math.max(travelMinutes, 1)),
  };
}

export function statusAt(schedule: Schedule, now: Date): OrderStatus {
  const t = now.getTime();
  if (t >= schedule.deliveredAt.getTime()) return "DELIVERED";
  if (t >= schedule.outForDeliveryAt.getTime()) return "OUT_FOR_DELIVERY";
  if (t >= schedule.preparingAt.getTime()) return "PREPARING";
  if (t >= schedule.acceptedAt.getTime()) return "ACCEPTED";
  return "PLACED";
}

export function scheduleInstant(schedule: Schedule, status: OrderStatus): Date {
  switch (status) {
    case "ACCEPTED":
      return schedule.acceptedAt;
    case "PREPARING":
      return schedule.preparingAt;
    case "OUT_FOR_DELIVERY":
      return schedule.outForDeliveryAt;
    case "DELIVERED":
      return schedule.deliveredAt;
    default:
      return schedule.placedAt;
  }
}

type OrderRow = typeof orders.$inferSelect;

/**
 * Brings one order up to date with the clock. Idempotent and safe to race: the status
 * update only moves forward from a non-terminal state, and events are unique per
 * (order, status).
 */
export async function advanceOrder(db: Db, order: OrderRow, now: Date = new Date()): Promise<OrderRow> {
  if (order.status === "CANCELLED" || order.status === "DELIVERED") return order;
  const due = statusAt(order, now);
  if (due === order.status) return order;

  const from = LIFECYCLE.indexOf(order.status as OrderStatus);
  const to = LIFECYCLE.indexOf(due);
  const passed = LIFECYCLE.slice(from + 1, to + 1);

  const updated = await db
    .update(orders)
    .set({ status: due })
    .where(and(eq(orders.id, order.id), inArray(orders.status, LIFECYCLE.slice(0, to))))
    .returning();
  if (updated.length === 0) {
    // Lost a race (another reader advanced it, or the user cancelled). Re-read the truth.
    const [fresh] = await db.select().from(orders).where(eq(orders.id, order.id));
    return fresh ?? order;
  }
  await db
    .insert(orderEvents)
    .values(passed.map((status) => ({ orderId: order.id, status, at: scheduleInstant(order, status) })))
    .onConflictDoNothing();
  return updated[0];
}

/** Simulated minutes until delivery, as the customer would read them on a real clock. */
export function minutesRemaining(order: Schedule & { status: string }, now: Date, simSpeed: number = config.simSpeed): number {
  if (order.status === "DELIVERED" || order.status === "CANCELLED") return 0;
  const realMs = Math.max(0, order.deliveredAt.getTime() - now.getTime());
  return Math.ceil((realMs * simSpeed) / 60_000);
}
