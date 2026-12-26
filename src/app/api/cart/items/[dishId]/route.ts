import { requireUser } from "@/auth/request";
import { setCartQuantity } from "@/commerce/cart";
import { json, readJson, route } from "@/lib/http";

type Context = { params: Promise<{ dishId: string }> };

/** PATCH {quantity}: set the quantity of a dish in the cart (0 removes it). */
export const PATCH = route<Context>(async (request, { params }) => {
  const user = await requireUser(request);
  const body = await readJson(request);
  return json({ cart: await setCartQuantity(user, (await params).dishId, Number(body.quantity)) });
});

export const DELETE = route<Context>(async (request, { params }) => {
  const user = await requireUser(request);
  return json({ cart: await setCartQuantity(user, (await params).dishId, 0) });
});
