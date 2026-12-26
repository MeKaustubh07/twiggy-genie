import { requireUser } from "@/auth/request";
import { getOrder } from "@/commerce/orders";
import { json, route } from "@/lib/http";

export const GET = route<{ params: Promise<{ id: string }> }>(async (request, { params }) => {
  const user = await requireUser(request);
  return json(await getOrder(user.userId, (await params).id));
});
