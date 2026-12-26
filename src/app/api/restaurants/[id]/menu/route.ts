import { requireUser } from "@/auth/request";
import { getMenu } from "@/commerce/menu";
import { json, optionalBoolean, optionalNumber, route } from "@/lib/http";

export const GET = route<{ params: Promise<{ id: string }> }>(async (request, { params }) => {
  const user = await requireUser(request);
  const q = new URL(request.url).searchParams;
  return json(
    await getMenu(user, (await params).id, {
      query: q.get("query") ?? undefined,
      onlySafe: optionalBoolean(q.get("only_safe")),
      vegOnly: optionalBoolean(q.get("veg")),
      maxPrice: optionalNumber(q.get("max_price")),
      minSpiceLevel: optionalNumber(q.get("min_spice")),
      maxSpiceLevel: optionalNumber(q.get("max_spice")),
    }),
  );
});
