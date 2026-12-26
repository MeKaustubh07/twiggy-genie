import { requireUser } from "@/auth/request";
import { previewOrder } from "@/commerce/orders";
import { normalizeBudget } from "@/guard/profile";
import { json, readJson, route } from "@/lib/http";

export const POST = route(async (request) => {
  const user = await requireUser(request);
  const body = await readJson(request);
  return json(await previewOrder(user, { maxTotal: normalizeBudget(body.max_total) }));
});
