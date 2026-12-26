import type { Catalogue } from "./catalog";
import { normalizeText } from "./query";
import type { Restaurant } from "./types";

/**
 * Finds restaurants a free-text query refers to by name ("Dosa Junction 7") or id
 * ("R007"). Restaurant names in the dataset are made of generic food words plus a
 * number, so name matching has to run before the query is read as cuisine or dish words:
 * "Sweet Kitchen 39" is a restaurant, not a request for desserts.
 */
export interface NameResolution {
  /** Restaurants the query names outright. */
  matched: Restaurant[];
  /** Near misses (right name with a different number, or the right number in this city): offered as "did you mean". */
  near: Restaurant[];
  /** The query with the matched name removed, ready for filter and dish parsing. */
  remainder: string;
}

const isNumber = (token: string) => /^\d+$/.test(token);

export function resolveRestaurantNames(query: string, catalogue: Catalogue, userCity: string | null): NameResolution {
  const text = normalizeText(query);
  if (!text) return { matched: [], near: [], remainder: "" };
  const tokens = text.split(" ");
  const tokenSet = new Set(tokens);
  const queryNumbers = tokens.filter(isNumber).map(Number);

  const ids = new Set<string>();
  for (const match of text.matchAll(/\br0*(\d{1,3})\b/g)) ids.add(`R${match[1].padStart(3, "0")}`);

  // Words that occur in restaurant names but in no dish name: seeing one means the user is naming a place.
  const dishWords = new Set<string>();
  for (const dish of catalogue.dishes.values()) for (const t of normalizeText(dish.baseName).split(" ")) dishWords.add(t);

  const full: Restaurant[] = [];
  const stem: Restaurant[] = [];
  const near: Restaurant[] = [];
  let namesAPlace = false;

  const parsedNames = [...catalogue.restaurants.values()].map((restaurant) => {
    const nameTokens = normalizeText(restaurant.name).split(" ");
    return { restaurant, words: nameTokens.filter((t) => !isNumber(t)), number: nameTokens.find(isNumber) };
  });
  for (const { words } of parsedNames) {
    if (words.some((w) => tokenSet.has(w) && !dishWords.has(w))) namesAPlace = true;
  }

  for (const { restaurant, words, number } of parsedNames) {
    if (ids.has(restaurant.id)) {
      full.push(restaurant);
      continue;
    }
    const wordsHit = words.length > 0 && words.every((w) => tokenSet.has(w));
    const numberHit = number !== undefined && queryNumbers.includes(Number(number));
    if (wordsHit && (numberHit || number === undefined)) full.push(restaurant);
    else if (wordsHit && queryNumbers.length === 0) stem.push(restaurant);
    else if (wordsHit) near.push(restaurant);
    else if (numberHit && namesAPlace && (!userCity || restaurant.city === userCity)) near.push(restaurant);
  }

  const matched = full.length > 0 ? full : stem;
  if (matched.length === 0) {
    // Deliverable suggestions first.
    near.sort((a, b) => Number(b.city === userCity) - Number(a.city === userCity));
    return { matched: [], near: near.slice(0, 5), remainder: text };
  }

  // Remove one occurrence of each name token so "chicken biryani from Biryani Hub 96" keeps "chicken biryani".
  const remaining = [...tokens];
  const nameTokens = new Set(matched.flatMap((r) => normalizeText(r.name).split(" ")));
  for (const token of nameTokens) {
    const index = remaining.indexOf(token);
    if (index >= 0) remaining.splice(index, 1);
  }
  const withoutIds = remaining.filter((t) => !/^r0*\d{1,3}$/.test(t));
  return { matched, near: [], remainder: withoutIds.join(" ") };
}
