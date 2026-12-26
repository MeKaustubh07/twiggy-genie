import { readFile } from "node:fs/promises";
import path from "node:path";
import { count, eq, sql } from "drizzle-orm";
import { hashPassword } from "@/auth/passwords";
import { findArea, findCity } from "@/commerce/geo";
import { ALLERGENS, VEG_TYPES, type Allergen, type Diet } from "@/commerce/types";
import { sanitizeName, sanitizeUntrustedText } from "@/guard/sanitize";
import type { Db } from "./client";
import { dishes, restaurants, users } from "./schema";

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

async function readJson<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(path.join(process.cwd(), "data", file), "utf8")) as T;
}

export interface SeedReport {
  restaurants: number;
  dishes: number;
  injectionsNeutralised: Array<{ id: string; name: string; signals: string[] }>;
}

/**
 * Loads the dataset as-is (ids untouched) with one transformation: restaurant
 * descriptions pass through the injection firewall, and the cleaned text is what the
 * rest of the system reads. Idempotent, so it is safe to run on every deploy.
 */
export async function seedCatalogue(db: Db): Promise<SeedReport> {
  const rawRestaurants = await readJson<RawRestaurant[]>("restaurants.json");
  const rawDishes = await readJson<RawDish[]>("dishes.json");
  const injectionsNeutralised: SeedReport["injectionsNeutralised"] = [];

  const restaurantRows = rawRestaurants.map((r) => {
    const result = sanitizeUntrustedText(r.description);
    if (result.flagged) injectionsNeutralised.push({ id: r.id, name: r.name, signals: result.signals });
    return {
      id: r.id,
      name: sanitizeName(r.name),
      city: r.city,
      cuisine: r.cuisine,
      description: result.clean,
      descriptionRaw: r.description,
      injectionFlagged: result.flagged,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      openHours: r.open_hours,
      isOpen: r.is_open === true,
      priceBand: r.price_band,
    };
  });

  const dishRows = rawDishes.map((d) => {
    if (!(VEG_TYPES as readonly string[]).includes(d.veg_type)) throw new Error(`Dish ${d.id}: unknown veg_type ${d.veg_type}`);
    const unknown = d.allergens.filter((a) => !(ALLERGENS as readonly string[]).includes(a));
    if (unknown.length) throw new Error(`Dish ${d.id}: unknown allergens ${unknown.join(", ")}`);
    return {
      id: d.id,
      restaurantId: d.restaurant_id,
      name: sanitizeName(d.name),
      vegType: d.veg_type,
      jainFriendly: d.jain_friendly === true,
      spiceLevel: d.spice_level,
      allergens: d.allergens as Allergen[],
      price: d.price,
      prepMinutes: d.prep_minutes,
      rating: d.rating,
    };
  });

  await db.transaction(async (tx) => {
    for (let i = 0; i < restaurantRows.length; i += 100) {
      await tx
        .insert(restaurants)
        .values(restaurantRows.slice(i, i + 100))
        .onConflictDoUpdate({
          target: restaurants.id,
          set: {
            name: sql`excluded.name`,
            city: sql`excluded.city`,
            cuisine: sql`excluded.cuisine`,
            description: sql`excluded.description`,
            descriptionRaw: sql`excluded.description_raw`,
            injectionFlagged: sql`excluded.injection_flagged`,
            lat: sql`excluded.lat`,
            lng: sql`excluded.lng`,
            rating: sql`excluded.rating`,
            openHours: sql`excluded.open_hours`,
            isOpen: sql`excluded.is_open`,
            priceBand: sql`excluded.price_band`,
          },
        });
    }
    for (let i = 0; i < dishRows.length; i += 500) {
      await tx
        .insert(dishes)
        .values(dishRows.slice(i, i + 500))
        .onConflictDoUpdate({
          target: dishes.id,
          set: {
            restaurantId: sql`excluded.restaurant_id`,
            name: sql`excluded.name`,
            vegType: sql`excluded.veg_type`,
            jainFriendly: sql`excluded.jain_friendly`,
            spiceLevel: sql`excluded.spice_level`,
            allergens: sql`excluded.allergens`,
            price: sql`excluded.price`,
            prepMinutes: sql`excluded.prep_minutes`,
            rating: sql`excluded.rating`,
          },
        });
    }
  });

  return { restaurants: restaurantRows.length, dishes: dishRows.length, injectionsNeutralised };
}

/** Public test logins, documented in the README. They are demo accounts, not secrets. */
export const DEMO_PASSWORD = "twiggy-demo";

export const DEMO_USERS: Array<{
  id: string;
  email: string;
  name: string;
  diet: Diet;
  allergens: Allergen[];
  city: string;
  area: string;
  addressLine: string;
  budget: number;
}> = [
  { id: "usr_DEMO_ASHA", email: "asha@twiggy.test", name: "Asha", diet: "veg", allergens: ["peanut"], city: "Bengaluru", area: "Indiranagar", addressLine: "12, 100 Feet Road", budget: 400 },
  { id: "usr_DEMO_ROHAN", email: "rohan@twiggy.test", name: "Rohan", diet: "nonveg", allergens: ["shellfish"], city: "Chennai", area: "Adyar", addressLine: "4, Gandhi Nagar 2nd Main", budget: 700 },
  { id: "usr_DEMO_MEERA", email: "meera@twiggy.test", name: "Meera", diet: "jain", allergens: ["gluten"], city: "Mumbai", area: "Bandra West", addressLine: "7, Hill Road", budget: 500 },
];

export async function seedDemoUsers(db: Db): Promise<number> {
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  for (const u of DEMO_USERS) {
    const city = findCity(u.city)!;
    const area = findArea(city, u.area)!;
    const values = {
      id: u.id,
      kind: "demo",
      email: u.email,
      passwordHash,
      name: u.name,
      diet: u.diet,
      allergens: u.allergens,
      city: city.name,
      area: area.name,
      addressLine: u.addressLine,
      lat: area.point.lat,
      lng: area.point.lng,
      budget: u.budget,
    };
    const existing = await db.select({ id: users.id }).from(users).where(eq(users.id, u.id));
    if (existing.length === 0) await db.insert(users).values(values).onConflictDoNothing();
  }
  return DEMO_USERS.length;
}

/** Local PGlite mode seeds itself on first start so `npm run dev` just works. */
export async function seedIfEmpty(db: Db): Promise<void> {
  const [{ n }] = await db.select({ n: count() }).from(restaurants);
  if (n === 0) await seedCatalogue(db);
  await seedDemoUsers(db);
}
