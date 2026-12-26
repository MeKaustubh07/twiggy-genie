import { requireUser } from "@/auth/request";
import { addToCart } from "@/commerce/cart";
import { AppError } from "@/lib/errors";
import { json, readJson, route } from "@/lib/http";

/** POST {dish_id, quantity?, replace_cart?}. Goes through the same diet and allergen policy as the MCP tool. */
export const POST = route(async (request) => {
  const user = await requireUser(request);
  const body = await readJson(request);
  if (typeof body.dish_id !== "string") throw new AppError("VALIDATION", "dish_id is required.");
  const quantity = body.quantity === undefined ? 1 : Number(body.quantity);
  return json(await addToCart(user, body.dish_id, quantity, { replaceCart: body.replace_cart === true }), { status: 201 });
});
