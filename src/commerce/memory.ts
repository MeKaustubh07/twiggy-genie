import { and, desc, eq, ne, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { orderItems, orders } from "@/db/schema";

/**
 * Preference memory, derived rather than stored: "your usual" is simply the dish this
 * user has ordered most often (cancelled orders excluded), newest order breaking ties.
 * Because it is computed from the orders table it can never drift from reality.
 */
export interface Usual {
  restaurant_id: string;
  restaurant_name: string;
  dish_id: string;
  dish_name: string;
  times_ordered: number;
}

export async function usualOrder(userId: string): Promise<Usual | null> {
  const db = await getDb();
  const [row] = await db
    .select({
      restaurant_id: orders.restaurantId,
      restaurant_name: orders.restaurantName,
      dish_id: orderItems.dishId,
      dish_name: orderItems.name,
      times_ordered: sql<number>`cast(sum(${orderItems.quantity}) as int)`,
      latest: sql<Date>`max(${orders.placedAt})`,
    })
    .from(orderItems)
    .innerJoin(orders, eq(orderItems.orderId, orders.id))
    .where(and(eq(orders.userId, userId), ne(orders.status, "CANCELLED")))
    .groupBy(orders.restaurantId, orders.restaurantName, orderItems.dishId, orderItems.name)
    .orderBy(desc(sql`sum(${orderItems.quantity})`), desc(sql`max(${orders.placedAt})`))
    .limit(1);
  if (!row) return null;
  const { latest: _latest, ...usual } = row;
  return usual;
}
