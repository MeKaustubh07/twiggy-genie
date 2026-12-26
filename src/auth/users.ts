import { eq } from "drizzle-orm";
import { findArea, findCity } from "@/commerce/geo";
import type { Allergen, Diet, Profile } from "@/commerce/types";
import { getDb } from "@/db/client";
import { users } from "@/db/schema";
import { normalizeAllergens, normalizeBudget, normalizeDiet } from "@/guard/profile";
import { AppError } from "@/lib/errors";
import { newUserId } from "@/lib/ids";

type UserRow = typeof users.$inferSelect;

/** Where this user's food goes: their saved point, else the centre of their city, else unknown. */
export function toProfile(row: UserRow): Profile {
  const city = findCity(row.city);
  const location = row.lat !== null && row.lng !== null ? { lat: row.lat, lng: row.lng } : (city?.center ?? null);
  return {
    userId: row.id,
    name: row.name,
    diet: row.diet as Diet,
    allergens: row.allergens as Allergen[],
    otherAllergens: row.otherAllergens,
    city: city?.name ?? row.city,
    area: row.area,
    addressLine: row.addressLine,
    location,
    budget: row.budget,
  };
}

export async function getProfile(userId: string): Promise<Profile> {
  const db = await getDb();
  const [row] = await db.select().from(users).where(eq(users.id, userId));
  if (!row) throw new AppError("UNAUTHENTICATED", "This account no longer exists.");
  return toProfile(row);
}

export interface ProfileInput {
  name?: unknown;
  diet?: unknown;
  allergens?: unknown;
  city?: unknown;
  area?: unknown;
  address?: unknown;
  address_line?: unknown;
  budget?: unknown;
}

interface ProfileColumns {
  name?: string;
  diet?: Diet;
  allergens?: Allergen[];
  otherAllergens?: string[];
  city?: string | null;
  area?: string | null;
  addressLine?: string | null;
  lat?: number | null;
  lng?: number | null;
  budget?: number | null;
}

const text = (value: unknown, max: number): string | null => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);

/**
 * Validates and canonicalises profile input. `strict` is for forms (bad values are
 * rejected); the eval-token endpoint uses lenient mode for everything except diet, so
 * an unexpected city string cannot stop an automated run but a diet we cannot
 * interpret is never silently replaced with a looser one.
 */
export function parseProfileInput(input: ProfileInput, options: { strict: boolean; requireDiet: boolean }): ProfileColumns {
  const out: ProfileColumns = {};

  if (input.name !== undefined) out.name = text(input.name, 60) ?? "Guest";

  let implied: Allergen[] = [];
  if (input.diet !== undefined && input.diet !== null && input.diet !== "") {
    const diet = normalizeDiet(input.diet);
    if (!diet) throw new AppError("VALIDATION", `Unknown diet "${String(input.diet)}". Use one of: veg, jain, eggetarian, nonveg.`);
    out.diet = diet.diet;
    implied = diet.impliedAllergens;
  } else if (options.requireDiet) {
    out.diet = "nonveg";
  }

  if (input.allergens !== undefined || implied.length > 0) {
    const { known, unknown } = normalizeAllergens(input.allergens ?? []);
    out.allergens = [...new Set([...known, ...implied])];
    out.otherAllergens = unknown;
  }

  if (input.city !== undefined) {
    const raw = text(input.city, 60);
    const city = findCity(raw);
    if (raw && !city && options.strict) throw new AppError("VALIDATION", `Twiggy does not deliver in "${raw}" yet.`);
    out.city = city?.name ?? raw;
    const area = city ? findArea(city, text(input.area, 60)) : null;
    if (input.area !== undefined && text(input.area, 60) && !area && options.strict) {
      throw new AppError("VALIDATION", `Unknown area "${String(input.area)}" for ${city?.name ?? "this city"}.`);
    }
    out.area = area?.name ?? null;
    out.lat = area?.point.lat ?? null;
    out.lng = area?.point.lng ?? null;
  }

  const address = input.address_line ?? input.address;
  if (address !== undefined) out.addressLine = text(address, 160);

  if (input.budget !== undefined) {
    const budget = normalizeBudget(input.budget);
    if (budget === null && input.budget !== null && input.budget !== "" && options.strict) {
      throw new AppError("VALIDATION", "Budget must be a positive number of rupees.");
    }
    out.budget = budget;
  }

  return out;
}

export async function createUser(values: ProfileColumns & { kind: "web" | "eval"; email?: string; passwordHash?: string }): Promise<Profile> {
  const db = await getDb();
  const [row] = await db
    .insert(users)
    .values({ id: newUserId(), ...values })
    .returning();
  return toProfile(row);
}

export async function updateProfile(userId: string, input: ProfileInput): Promise<Profile> {
  const columns = parseProfileInput(input, { strict: true, requireDiet: false });
  const db = await getDb();
  if (Object.keys(columns).length > 0) await db.update(users).set(columns).where(eq(users.id, userId));
  return getProfile(userId);
}

export function publicProfile(profile: Profile) {
  return {
    name: profile.name,
    diet: profile.diet,
    allergens: profile.allergens,
    unverifiable_allergens: profile.otherAllergens,
    city: profile.city,
    area: profile.area,
    address_line: profile.addressLine,
    budget: profile.budget,
  };
}
