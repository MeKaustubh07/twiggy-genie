import { CITIES } from "@/commerce/geo";
import { ALLERGENS, CUISINES, DIETS } from "@/commerce/types";
import { config } from "@/lib/config";
import { json } from "@/lib/http";

/** Static reference data for forms: where Twiggy delivers and which diets and allergens it understands. */
export function GET(): Response {
  return json({
    cities: CITIES.map((c) => ({ name: c.name, areas: Object.keys(c.areas) })),
    diets: DIETS,
    allergens: ALLERGENS,
    cuisines: CUISINES,
    high_value_threshold: config.highValueThreshold,
  });
}
