import { getDb } from "@/db/client";
import { dishes, restaurants } from "@/db/schema";
import { config } from "@/lib/config";
import { AppError } from "@/lib/errors";
import type { Allergen, Dish, Restaurant, VegType } from "./types";

/**
 * The catalogue is static seed data (120 restaurants, 3,000 dishes), so it is read from
 * Postgres once per server instance and held in memory. Postgres stays the source of
 * truth; this cache makes search a pure in-process function and keeps tool calls fast.
 */
export interface Catalogue {
  restaurants: Map<string, Restaurant>;
  dishes: Map<string, Dish>;
  dishesByRestaurant: Map<string, Dish[]>;
}

const TTL_MS = 5 * 60 * 1000;
const store = globalThis as unknown as { __twiggyCatalogue?: { at: number; value: Promise<Catalogue> } };

const VARIANT_SUFFIX = /\s*\((regular|large|special|combo)\)\s*$/i;

export function baseNameOf(name: string): string {
  return name.replace(VARIANT_SUFFIX, "").trim().toLowerCase();
}

async function load(): Promise<Catalogue> {
  const db = await getDb();
  // description_raw is intentionally not selected: unsanitised text never enters application memory.
  const restaurantRows = await db
    .select({
      id: restaurants.id,
      name: restaurants.name,
      city: restaurants.city,
      cuisine: restaurants.cuisine,
      description: restaurants.description,
      injectionFlagged: restaurants.injectionFlagged,
      lat: restaurants.lat,
      lng: restaurants.lng,
      rating: restaurants.rating,
      openHours: restaurants.openHours,
      isOpen: restaurants.isOpen,
      priceBand: restaurants.priceBand,
    })
    .from(restaurants);
  const dishRows = await db.select().from(dishes);

  const catalogue: Catalogue = { restaurants: new Map(), dishes: new Map(), dishesByRestaurant: new Map() };
  for (const r of restaurantRows) {
    catalogue.restaurants.set(r.id, { ...r, rating: round1(r.rating) });
    catalogue.dishesByRestaurant.set(r.id, []);
  }
  for (const d of dishRows) {
    const dish: Dish = {
      id: d.id,
      restaurantId: d.restaurantId,
      name: d.name,
      baseName: baseNameOf(d.name),
      vegType: d.vegType as VegType,
      jainFriendly: d.jainFriendly,
      spiceLevel: d.spiceLevel,
      allergens: d.allergens as Allergen[],
      price: d.price,
      prepMinutes: d.prepMinutes,
      rating: round1(d.rating),
    };
    catalogue.dishes.set(dish.id, dish);
    catalogue.dishesByRestaurant.get(dish.restaurantId)?.push(dish);
  }
  return catalogue;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function getCatalogue(): Promise<Catalogue> {
  const cached = store.__twiggyCatalogue;
  if (cached && Date.now() - cached.at < TTL_MS) return cached.value;
  const value = load();
  store.__twiggyCatalogue = { at: Date.now(), value };
  value.catch(() => {
    if (store.__twiggyCatalogue?.value === value) store.__twiggyCatalogue = undefined;
  });
  return value;
}

export function invalidateCatalogue(): void {
  store.__twiggyCatalogue = undefined;
}

/** Ids arrive from humans and models: accept "r7", "R007", " d12 " and normalise to the dataset's form. */
export function canonicalRestaurantId(input: string): string {
  const match = /^\s*r[\s\-_]*0*(\d{1,3})\s*$/i.exec(input);
  return match ? `R${match[1].padStart(3, "0")}` : input.trim();
}

export function canonicalDishId(input: string): string {
  const match = /^\s*d[\s\-_]*0*(\d{1,4})\s*$/i.exec(input);
  return match ? `D${match[1].padStart(4, "0")}` : input.trim();
}

export async function requireRestaurant(id: string): Promise<Restaurant> {
  const catalogue = await getCatalogue();
  const restaurant = catalogue.restaurants.get(canonicalRestaurantId(id));
  if (!restaurant) {
    throw new AppError("NOT_FOUND", `No restaurant with id "${id}". Restaurant ids look like R001 to R120; use search_restaurants to find one.`);
  }
  return restaurant;
}

export async function requireDish(id: string): Promise<Dish> {
  const catalogue = await getCatalogue();
  const dish = catalogue.dishes.get(canonicalDishId(id));
  if (!dish) {
    throw new AppError("NOT_FOUND", `No dish with id "${id}". Dish ids look like D0001 to D3000; use get_menu to list a restaurant's dishes.`);
  }
  return dish;
}

/** "10:00-23:00" and "18:00-02:00" (wraps past midnight), evaluated in India Standard Time. */
export function withinOpenHours(openHours: string, now: Date): boolean {
  const match = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/.exec(openHours.trim());
  if (!match) return true;
  const [open, close] = [Number(match[1]) * 60 + Number(match[2]), Number(match[3]) * 60 + Number(match[4])];
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  const minutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return open <= close ? minutes >= open && minutes < close : minutes >= open || minutes < close;
}

/** Can this restaurant take an order right now? `is_open` from the dataset decides; hours only if enabled. */
export function isOpenNow(restaurant: Pick<Restaurant, "isOpen" | "openHours">, now: Date = new Date()): boolean {
  if (!restaurant.isOpen) return false;
  return config.enforceOpenHours ? withinOpenHours(restaurant.openHours, now) : true;
}
