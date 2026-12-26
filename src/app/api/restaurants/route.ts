import { requireUser } from "@/auth/request";
import { searchRestaurants } from "@/commerce/search";
import { normalizeAllergens } from "@/guard/profile";
import { AppError } from "@/lib/errors";
import { json, optionalBoolean, optionalNumber, route } from "@/lib/http";

const SORTS = ["relevance", "rating", "eta", "price"] as const;

/** GET /api/restaurants?query=&cuisine=&veg=&max_price=&min_rating=&max_eta=&min_spice=&max_spice=&sort=&limit= */
export const GET = route(async (request) => {
  const user = await requireUser(request);
  const q = new URL(request.url).searchParams;
  const sort = q.get("sort") ?? undefined;
  if (sort && !(SORTS as readonly string[]).includes(sort)) throw new AppError("VALIDATION", `sort must be one of: ${SORTS.join(", ")}.`);
  const result = await searchRestaurants(user, {
    query: q.get("query") ?? q.get("q") ?? undefined,
    cuisine: q.get("cuisine") ?? undefined,
    city: q.get("city") ?? undefined,
    vegOnly: optionalBoolean(q.get("veg")),
    maxPrice: optionalNumber(q.get("max_price")),
    minRating: optionalNumber(q.get("min_rating")),
    maxEtaMinutes: optionalNumber(q.get("max_eta")),
    minSpiceLevel: optionalNumber(q.get("min_spice")),
    maxSpiceLevel: optionalNumber(q.get("max_spice")),
    excludeAllergens: q.get("exclude_allergens") ? normalizeAllergens(q.get("exclude_allergens")).known : undefined,
    includeClosed: optionalBoolean(q.get("include_closed")),
    sortBy: sort as (typeof SORTS)[number] | undefined,
    limit: optionalNumber(q.get("limit")),
  });
  return json(result);
});
