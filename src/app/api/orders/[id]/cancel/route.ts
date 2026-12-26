import { requireUser } from "@/auth/request";
import { cancelOrder } from "@/commerce/orders";
import { json, route } from "@/lib/http";

export const POST = route<{ params: Promise<{ id: string }> }>(async (request, { params }) => {
  const user = await requireUser(request);
  return json(await cancelOrder(user.userId, (await params).id));
});
