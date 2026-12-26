import { requireUser } from "@/auth/request";
import { usualOrder } from "@/commerce/memory";
import { listOrders, placeOrder } from "@/commerce/orders";
import { json, optionalNumber, readJson, route } from "@/lib/http";

export const GET = route(async (request) => {
  const user = await requireUser(request);
  const limit = optionalNumber(new URL(request.url).searchParams.get("limit")) ?? 10;
  return json({ orders: await listOrders(user.userId, limit), usual: await usualOrder(user.userId) });
});

/** POST {confirmation_id, reconfirmed?}. There is no way to create an order without a confirmation from /api/orders/preview. */
export const POST = route(async (request) => {
  const user = await requireUser(request);
  const body = await readJson(request);
  const order = await placeOrder(user, typeof body.confirmation_id === "string" ? body.confirmation_id : null, { reconfirmed: body.reconfirmed === true });
  return json(order, { status: 201 });
});
