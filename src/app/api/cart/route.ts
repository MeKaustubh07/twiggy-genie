import { requireUser } from "@/auth/request";
import { clearCart, getCartView } from "@/commerce/cart";
import { json, route } from "@/lib/http";

export const GET = route(async (request) => json({ cart: await getCartView(await requireUser(request)) }));
export const DELETE = route(async (request) => json({ cart: await clearCart(await requireUser(request)) }));
