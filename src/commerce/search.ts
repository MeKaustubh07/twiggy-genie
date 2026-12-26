import { allergenLabel, checkDish, dietLabel } from "@/guard/policy";
import { getCatalogue, isOpenNow, type Catalogue } from "./catalog";
import { CITIES, deliveryFor, findCity, type Delivery } from "./geo";
import { resolveRestaurantNames } from "./names";
import { normalizeText, parseQuery, type Meal } from "./query";
import { CUISINES, type Allergen, type Dish, type Profile, type Restaurant } from "./types";
import { dishView, restaurantView, type DishView, type RestaurantView } from "./views";

export interface SearchFilters {
  query?: string;
  cuisine?: string;
  city?: string;
  vegOnly?: boolean;
  jainOnly?: boolean;
  maxPrice?: number;
  minRating?: number;
  maxEtaMinutes?: number;
  minSpiceLevel?: number;
  maxSpiceLevel?: number;
  excludeAllergens?: Allergen[];
  includeClosed?: boolean;
  sortBy?: "relevance" | "rating" | "eta" | "price";
  limit?: number;
  dishesPerRestaurant?: number;
}

export interface RestaurantHit extends RestaurantView {
  /** ETA of the fastest matching dish: its prep time plus travel to this user. */
  eta_minutes: number | null;
  matching_dish_count: number;
  matching_dishes: DishView[];
}

export interface SearchResult {
  city: string | null;
  applied_filters: Record<string, unknown>;
  total_matches: number;
  restaurants: RestaurantHit[];
  closed_matches: Array<{ restaurant_id: string; name: string; note: string }>;
  did_you_mean: Array<{ restaurant_id: string; name: string; city: string; cuisine: string; is_open: boolean }>;
  hidden_for_your_safety: { dishes_hidden: number; reasons: string[] } | null;
  unmatched_terms: string[];
  alternatives: { why: string; restaurants: RestaurantHit[] } | null;
  notes: string[];
}

/** Everything a search is constrained by, after merging explicit filters with the parsed free text. */
interface Constraints {
  named: Set<string> | null;
  city: string | null;
  cuisine: string | null;
  dishTerms: string[];
  /** 1 = every query word must be in the dish name. Lowered only when looking for near matches. */
  minRelevance: number;
  vegOnly: boolean;
  jainOnly: boolean;
  maxPrice: number | null;
  minRating: number | null;
  maxEta: number | null;
  minSpice: number | null;
  maxSpice: number | null;
  exclude: Allergen[];
  includeClosed: boolean;
  light: boolean;
  meal: Meal | null;
  sort: "relevance" | "rating" | "eta" | "price";
}

interface Candidate {
  restaurant: Restaurant;
  delivery: Delivery;
  open: boolean;
  dishes: Array<{ dish: Dish; relevance: number }>;
}

const vocabularies = new WeakMap<Catalogue, Set<string>>();

/** Every word that appears in a dish name. A query word outside this set cannot be a dish. */
export function dishVocabulary(catalogue: Catalogue): Set<string> {
  let vocabulary = vocabularies.get(catalogue);
  if (!vocabulary) {
    vocabulary = new Set<string>();
    for (const dish of catalogue.dishes.values()) for (const token of normalizeText(dish.baseName).split(" ")) vocabulary.add(token);
    vocabulary.delete("veg");
    vocabularies.set(catalogue, vocabulary);
  }
  return vocabulary;
}

function relevanceOf(dish: Dish, terms: string[]): number {
  if (terms.length === 0) return 1;
  const tokens = normalizeText(dish.baseName).split(" ");
  return terms.filter((t) => tokens.includes(t)).length / terms.length;
}

function canonicalCuisine(input: string | undefined): string | null | "unknown" {
  if (!input?.trim()) return null;
  const wanted = input.trim().toLowerCase();
  const exact = CUISINES.find((c) => c.toLowerCase() === wanted || c.toLowerCase().replace(/s$/, "") === wanted.replace(/s$/, ""));
  return exact ?? parseQuery(input).cuisine ?? "unknown";
}

function collect(profile: Profile, c: Constraints, catalogue: Catalogue, now: Date) {
  const candidates: Candidate[] = [];
  const closedNamed: Restaurant[] = [];
  const hiddenReasons = new Map<string, number>();
  const guardProfile = { diet: profile.diet, allergens: [...new Set([...profile.allergens, ...c.exclude])] };
  const mainsOnly = (c.meal === "lunch" || c.meal === "dinner") && !c.cuisine && c.dishTerms.length === 0;

  for (const restaurant of catalogue.restaurants.values()) {
    const named = c.named?.has(restaurant.id) ?? false;
    if (c.named && !named) continue;
    if (!named) {
      if (c.city && restaurant.city !== c.city) continue;
      if (c.cuisine && restaurant.cuisine !== c.cuisine) continue;
      if (c.minRating !== null && restaurant.rating < c.minRating) continue;
      if (mainsOnly && restaurant.cuisine === "Desserts") continue;
    }
    const delivery = deliveryFor(profile.location, restaurant);
    if (!named && !delivery.deliverable) continue;
    const open = isOpenNow(restaurant, now);

    const dishes: Candidate["dishes"] = [];
    for (const dish of catalogue.dishesByRestaurant.get(restaurant.id) ?? []) {
      const relevance = relevanceOf(dish, c.dishTerms);
      if (c.dishTerms.length > 0 && relevance < c.minRelevance) continue;
      if (c.maxPrice !== null && dish.price > c.maxPrice) continue;
      if (c.minSpice !== null && dish.spiceLevel < c.minSpice) continue;
      if (c.maxSpice !== null && dish.spiceLevel > c.maxSpice) continue;
      if (c.maxEta !== null && dish.prepMinutes + delivery.travelMinutes > c.maxEta) continue;
      if (c.vegOnly && dish.vegType !== "veg") continue;
      if (c.jainOnly && !(dish.vegType === "veg" && dish.jainFriendly)) continue;
      const violations = checkDish(guardProfile, dish);
      if (violations.length > 0) {
        if (open || named) {
          for (const v of violations) {
            const reason = v.code === "ALLERGEN_BLOCKED" ? `contain ${v.allergens!.map(allergenLabel).join(" and ")}` : `are not ${dietLabel(profile.diet)}`;
            hiddenReasons.set(reason, (hiddenReasons.get(reason) ?? 0) + 1);
          }
        }
        continue;
      }
      dishes.push({ dish, relevance });
    }

    if (!open && !c.includeClosed) {
      if (named) closedNamed.push(restaurant);
      continue;
    }
    if (dishes.length === 0 && !named) continue;
    candidates.push({ restaurant, delivery, open, dishes });
  }

  // When the query names a dish, keep only the best level of match ("chicken biryani" beats plain "biryani").
  if (c.dishTerms.length > 0) {
    const best = Math.max(0, ...candidates.flatMap((x) => x.dishes.map((d) => d.relevance)));
    for (const candidate of candidates) candidate.dishes = candidate.dishes.filter((d) => d.relevance === best);
  }
  const kept = candidates.filter((x) => x.dishes.length > 0 || c.named?.has(x.restaurant.id));
  return { candidates: kept, closedNamed, hiddenReasons };
}

function toHits(profile: Profile, c: Constraints, candidates: Candidate[], limit: number, perRestaurant: number, now: Date): RestaurantHit[] {
  const dietProfile = { diet: profile.diet, allergens: profile.allergens };
  const score = (x: Candidate) => {
    let value = x.restaurant.rating * 4 - x.delivery.travelMinutes * 0.2;
    if (c.named?.has(x.restaurant.id)) value += 100;
    if (c.light && x.restaurant.cuisine === "Healthy") value += 6;
    if (c.meal === "breakfast" && x.restaurant.cuisine === "South Indian") value += 5;
    if (c.meal === "snack" && x.restaurant.cuisine === "Street Food") value += 5;
    value += Math.max(0, ...x.dishes.map((d) => d.dish.rating)) * 2;
    return value;
  };
  const fastest = (x: Candidate) => Math.min(...x.dishes.map((d) => d.dish.prepMinutes)) + x.delivery.travelMinutes;
  const cheapest = (x: Candidate) => Math.min(...x.dishes.map((d) => d.dish.price));

  const ordered = [...candidates].sort((a, b) => {
    if (c.sort === "rating") return b.restaurant.rating - a.restaurant.rating || score(b) - score(a);
    if (c.sort === "eta") return fastest(a) - fastest(b) || score(b) - score(a);
    if (c.sort === "price") return cheapest(a) - cheapest(b) || score(b) - score(a);
    return score(b) - score(a);
  });

  return ordered.slice(0, limit).map((x) => {
    const dishes = [...x.dishes].sort((a, b) => {
      if (c.sort === "price") return a.dish.price - b.dish.price || b.dish.rating - a.dish.rating;
      if (c.sort === "eta") return a.dish.prepMinutes - b.dish.prepMinutes || b.dish.rating - a.dish.rating;
      if (c.light && a.dish.spiceLevel !== b.dish.spiceLevel) return a.dish.spiceLevel - b.dish.spiceLevel;
      return b.dish.rating - a.dish.rating || a.dish.price - b.dish.price;
    });
    return {
      ...restaurantView(x.restaurant, x.delivery, now),
      eta_minutes: x.dishes.length ? fastest(x) : null,
      matching_dish_count: x.dishes.length,
      matching_dishes: dishes.slice(0, perRestaurant).map((d) => dishView(d.dish, x.delivery.travelMinutes, dietProfile)),
    };
  });
}

function summariseHidden(reasons: Map<string, number>): SearchResult["hidden_for_your_safety"] {
  if (reasons.size === 0) return null;
  const entries = [...reasons.entries()].sort((a, b) => b[1] - a[1]);
  return {
    dishes_hidden: Math.max(...entries.map(([, n]) => n)),
    reasons: entries.map(([reason, n]) => `${n} matching dish${n === 1 ? "" : "es"} hidden because they ${reason}.`),
  };
}

/**
 * Restaurant and dish search for one user. The user's diet and allergens are always
 * applied, so anything listed under `matching_dishes` can be added to their cart.
 * When nothing fits, constraints are relaxed in a fixed order (never price, diet or
 * allergens) and the result is returned separately under `alternatives`.
 */
export async function searchRestaurants(profile: Profile, filters: SearchFilters, now: Date = new Date()): Promise<SearchResult> {
  const catalogue = await getCatalogue();
  const notes: string[] = [];
  const limit = Math.min(Math.max(filters.limit ?? 5, 1), 10);
  const perRestaurant = Math.min(Math.max(filters.dishesPerRestaurant ?? 4, 1), 8);

  const requestedCity = filters.city?.trim() ? findCity(filters.city) : null;
  if (filters.city?.trim() && !requestedCity) {
    notes.push(`Twiggy does not deliver in "${filters.city.trim()}". Cities served: ${CITIES.map((c) => c.name).join(", ")}.`);
  }
  const city = requestedCity?.name ?? findCity(profile.city)?.name ?? null;
  if (!city && !filters.city) notes.push("No delivery city on this profile, so restaurants from every city are shown and ETAs assume the centre of each restaurant's city.");

  const names = resolveRestaurantNames(filters.query ?? "", catalogue, city);
  const parsed = parseQuery(names.remainder);
  const vocabulary = dishVocabulary(catalogue);
  const dishTerms = parsed.terms.filter((t) => vocabulary.has(t));
  const unmatched = parsed.terms.filter((t) => !vocabulary.has(t) && !/^\d+$/.test(t));

  const cuisine = canonicalCuisine(filters.cuisine);
  if (cuisine === "unknown") notes.push(`"${filters.cuisine}" is not a cuisine on Twiggy. Available: ${CUISINES.join(", ")}.`);

  const constraints: Constraints = {
    named: names.matched.length > 0 ? new Set(names.matched.map((r) => r.id)) : null,
    city,
    cuisine: cuisine === "unknown" ? null : (cuisine ?? parsed.cuisine),
    dishTerms,
    minRelevance: 1,
    vegOnly: filters.vegOnly ?? parsed.vegOnly,
    jainOnly: filters.jainOnly ?? parsed.jainOnly,
    maxPrice: filters.maxPrice ?? parsed.maxPrice,
    minRating: filters.minRating ?? null,
    maxEta: filters.maxEtaMinutes ?? parsed.maxEtaMinutes,
    minSpice: filters.minSpiceLevel ?? parsed.minSpice,
    maxSpice: filters.maxSpiceLevel ?? parsed.maxSpice,
    exclude: [...new Set([...(filters.excludeAllergens ?? []), ...parsed.excludeAllergens])],
    includeClosed: filters.includeClosed ?? false,
    light: parsed.light,
    meal: parsed.meal,
    sort: filters.sortBy ?? parsed.sort ?? "relevance",
  };

  const impossible = (filters.city?.trim() && !requestedCity) || cuisine === "unknown" || (unmatched.length > 0 && dishTerms.length === 0 && !constraints.named && !constraints.cuisine);
  const first = impossible ? { candidates: [], closedNamed: [], hiddenReasons: new Map<string, number>() } : collect(profile, constraints, catalogue, now);
  const restaurants = toHits(profile, constraints, first.candidates, limit, perRestaurant, now);

  if (unmatched.length > 0) {
    notes.push(`Nothing on Twiggy matches "${unmatched.join(" ")}"${dishTerms.length ? `; searched for "${dishTerms.join(" ")}" instead` : ""}.`);
  }
  for (const r of restaurants) {
    if (!r.delivers_to_you) notes.push(`${r.name} is in ${r.city}, outside this user's delivery area. It cannot be ordered from.`);
  }

  let alternatives: SearchResult["alternatives"] = null;
  // A near-miss on a restaurant name is answered by did_you_mean, not by unrelated dishes.
  if (restaurants.every((r) => r.matching_dishes.length === 0) && names.near.length === 0) {
    alternatives = findAlternatives(profile, constraints, catalogue, limit, perRestaurant, now, dishTerms.length > 0);
  }
  const specific = dishTerms.length > 0 || constraints.cuisine !== null || constraints.named !== null;

  return {
    city,
    applied_filters: {
      diet: profile.diet,
      allergens_excluded: [...new Set([...profile.allergens, ...constraints.exclude])],
      cuisine: constraints.cuisine,
      restaurants_named: names.matched.map((r) => r.id),
      dish_terms: dishTerms,
      veg_only: constraints.vegOnly,
      jain_only: constraints.jainOnly,
      max_price: constraints.maxPrice,
      min_rating: constraints.minRating,
      max_eta_minutes: constraints.maxEta,
      min_spice_level: constraints.minSpice,
      max_spice_level: constraints.maxSpice,
      open_only: !constraints.includeClosed,
      sort_by: constraints.sort,
    },
    total_matches: first.candidates.length,
    restaurants,
    closed_matches: first.closedNamed.map((r) => ({ restaurant_id: r.id, name: r.name, note: `${r.name} is closed right now and cannot take orders.` })),
    did_you_mean: names.near.map((r) => ({ restaurant_id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, is_open: isOpenNow(r, now) })),
    hidden_for_your_safety: specific ? summariseHidden(first.hiddenReasons) : null,
    unmatched_terms: unmatched,
    alternatives,
    notes,
  };
}

/** Relaxation ladder. Price, diet, allergens, veg/Jain flags and minimum rating are never relaxed. */
function findAlternatives(
  profile: Profile,
  c: Constraints,
  catalogue: Catalogue,
  limit: number,
  perRestaurant: number,
  now: Date,
  hadDishQuery: boolean,
): SearchResult["alternatives"] {
  const base: Constraints = { ...c, named: null, includeClosed: false };
  const cuisineOfQuery = hadDishQuery ? dominantCuisine(c.dishTerms, catalogue) : null;
  const ladder: Array<{ why: string; constraints: Constraints }> = [];

  if (c.dishTerms.length > 1) {
    ladder.push({
      why: `No dish matches all of "${c.dishTerms.join(" ")}" here; these match part of it.`,
      constraints: { ...base, minRelevance: 0.5 },
    });
  }
  if (hadDishQuery) {
    ladder.push({
      why: "Nothing matches that exact dish safely, so here are other dishes from the same kind of restaurant that fit this profile.",
      constraints: { ...base, dishTerms: [], cuisine: c.cuisine ?? cuisineOfQuery },
    });
  }
  if (c.maxEta !== null) ladder.push({ why: `Nothing arrives within ${c.maxEta} minutes; these take a little longer.`, constraints: { ...base, maxEta: null } });
  if (c.minSpice !== null || c.maxSpice !== null) ladder.push({ why: "Nothing matches that spice level; these are the closest safe options.", constraints: { ...base, minSpice: null, maxSpice: null, maxEta: null } });
  ladder.push({
    why: "Nothing matches the request as asked. These are well-rated dishes nearby that fit this profile's diet, allergens and price limit.",
    constraints: { ...base, dishTerms: [], cuisine: null, minSpice: null, maxSpice: null, maxEta: null, meal: null },
  });

  if (c.maxPrice !== null) {
    // Last resort: be honest that nothing fits the price, and show the cheapest safe dishes clearly marked as over it.
    ladder.push({
      why: `Nothing that fits this profile costs Rs ${c.maxPrice} or less${c.city ? ` in ${c.city}` : ""}. These are the cheapest safe dishes, and they are OVER that limit.`,
      constraints: { ...base, dishTerms: [], cuisine: null, minSpice: null, maxSpice: null, maxEta: null, meal: null, light: false, maxPrice: null, sort: "price" },
    });
  }

  for (const step of ladder) {
    const { candidates } = collect(profile, step.constraints, catalogue, now);
    if (candidates.length > 0) return { why: step.why, restaurants: toHits(profile, step.constraints, candidates, Math.min(limit, 3), Math.min(perRestaurant, 3), now) };
  }
  return null;
}

function dominantCuisine(dishTerms: string[], catalogue: Catalogue): string | null {
  if (dishTerms.length === 0) return null;
  const counts = new Map<string, number>();
  for (const dish of catalogue.dishes.values()) {
    if (relevanceOf(dish, dishTerms) < 1) continue;
    const cuisine = catalogue.restaurants.get(dish.restaurantId)?.cuisine;
    if (cuisine) counts.set(cuisine, (counts.get(cuisine) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}
