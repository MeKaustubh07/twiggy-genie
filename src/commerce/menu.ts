import { isDishSafe } from "@/guard/policy";
import { getCatalogue, requireRestaurant } from "./catalog";
import { normalizeText, parseQuery } from "./query";
import { dishVocabulary } from "./search";
import type { Dish, Profile } from "./types";
import { deliveryTo, dietProfileOf, dishView, restaurantView, type DishView, type RestaurantView } from "./views";

export interface MenuOptions {
  query?: string;
  onlySafe?: boolean;
  vegOnly?: boolean;
  maxPrice?: number;
  minSpiceLevel?: number;
  maxSpiceLevel?: number;
}

export interface MenuView {
  restaurant: RestaurantView;
  can_order: boolean;
  cannot_order_reason: string | null;
  dish_count: number;
  safe_dish_count: number;
  /** Highest-rated dishes that pass this user's diet and allergen policy. */
  recommended_dish_ids: string[];
  dishes: DishView[];
  notes: string[];
}

export async function getMenu(profile: Profile, restaurantId: string, options: MenuOptions = {}, now: Date = new Date()): Promise<MenuView> {
  const restaurant = await requireRestaurant(restaurantId);
  const catalogue = await getCatalogue();
  const delivery = deliveryTo(profile, restaurant);
  const dietProfile = dietProfileOf(profile);
  const view = restaurantView(restaurant, delivery, now);
  const notes: string[] = [];

  const parsed = parseQuery(options.query ?? "");
  const vocabulary = dishVocabulary(catalogue);
  const terms = parsed.terms.filter((t) => vocabulary.has(t));
  const maxPrice = options.maxPrice ?? parsed.maxPrice;
  const minSpice = options.minSpiceLevel ?? parsed.minSpice;
  const maxSpice = options.maxSpiceLevel ?? parsed.maxSpice;
  const vegOnly = options.vegOnly ?? parsed.vegOnly;

  const all = catalogue.dishesByRestaurant.get(restaurant.id) ?? [];
  const matches = (dish: Dish) => {
    if (terms.length > 0) {
      const tokens = normalizeText(dish.baseName).split(" ");
      if (!terms.every((t) => tokens.includes(t))) return false;
    }
    if (maxPrice !== null && maxPrice !== undefined && dish.price > maxPrice) return false;
    if (minSpice !== null && minSpice !== undefined && dish.spiceLevel < minSpice) return false;
    if (maxSpice !== null && maxSpice !== undefined && dish.spiceLevel > maxSpice) return false;
    if (vegOnly && dish.vegType !== "veg") return false;
    return true;
  };

  let filtered = all.filter(matches);
  if (filtered.length === 0 && all.length > 0 && (terms.length > 0 || maxPrice || minSpice || maxSpice || vegOnly)) {
    notes.push("No dish on this menu matches those filters, so the full menu is shown.");
    filtered = all;
  }

  const views = filtered
    .map((dish) => dishView(dish, delivery.travelMinutes, dietProfile))
    .filter((d) => !options.onlySafe || d.safe_for_you)
    // Safe dishes first, best rated first: the top of the list is always something this user can order.
    .sort((a, b) => Number(b.safe_for_you) - Number(a.safe_for_you) || b.rating - a.rating || a.price - b.price);

  const safe = all.filter((dish) => isDishSafe(dietProfile, dish)).sort((a, b) => b.rating - a.rating || a.price - b.price);

  let cannotOrder: string | null = null;
  if (!view.is_open) cannotOrder = `${restaurant.name} is closed right now and cannot take orders.`;
  else if (!delivery.deliverable) cannotOrder = `${restaurant.name} is in ${restaurant.city}, outside this user's delivery area.`;
  else if (safe.length === 0) cannotOrder = `Nothing on this menu fits this profile's diet and allergens.`;
  if (delivery.locationAssumed) notes.push("This profile has no delivery location, so ETAs assume the centre of the restaurant's city.");

  return {
    restaurant: view,
    can_order: cannotOrder === null,
    cannot_order_reason: cannotOrder,
    dish_count: all.length,
    safe_dish_count: safe.length,
    recommended_dish_ids: safe.slice(0, 3).map((d) => d.id),
    dishes: views,
    notes,
  };
}

/**
 * Safe substitutes for a dish this user cannot have: closest by name first (same base
 * dish, then shared words), then by rating. Looks in the same restaurant, and falls
 * back to the same cuisine nearby, so a refusal always comes with a way forward.
 */
export async function safeAlternatives(profile: Profile, blocked: Dish, limit = 3): Promise<DishView[]> {
  const catalogue = await getCatalogue();
  const dietProfile = dietProfileOf(profile);
  const home = catalogue.restaurants.get(blocked.restaurantId);
  if (!home) return [];
  const blockedTokens = normalizeText(blocked.baseName).split(" ");
  const similarity = (dish: Dish) => normalizeText(dish.baseName).split(" ").filter((t) => blockedTokens.includes(t)).length;
  const rank = (a: Dish, b: Dish) => similarity(b) - similarity(a) || b.rating - a.rating || Math.abs(a.price - blocked.price) - Math.abs(b.price - blocked.price);

  const results: DishView[] = [];
  const seenNames = new Set<string>();
  const push = (dish: Dish, restaurantId: string) => {
    const restaurant = catalogue.restaurants.get(restaurantId)!;
    const key = `${restaurantId}:${dish.baseName}`;
    if (seenNames.has(key) || results.length >= limit) return;
    seenNames.add(key);
    results.push(dishView(dish, deliveryTo(profile, restaurant).travelMinutes, dietProfile));
  };

  const sameRestaurant = (catalogue.dishesByRestaurant.get(home.id) ?? []).filter((d) => d.id !== blocked.id && isDishSafe(dietProfile, d)).sort(rank);
  for (const dish of sameRestaurant) push(dish, home.id);

  if (results.length < limit) {
    for (const restaurant of catalogue.restaurants.values()) {
      if (restaurant.id === home.id || restaurant.city !== home.city || restaurant.cuisine !== home.cuisine || !restaurant.isOpen) continue;
      const safe = (catalogue.dishesByRestaurant.get(restaurant.id) ?? []).filter((d) => isDishSafe(dietProfile, d)).sort(rank);
      if (safe[0]) push(safe[0], restaurant.id);
      if (results.length >= limit) break;
    }
  }
  return results;
}
