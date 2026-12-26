export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"] as const;
export type Allergen = (typeof ALLERGENS)[number];

export const VEG_TYPES = ["veg", "egg", "nonveg"] as const;
export type VegType = (typeof VEG_TYPES)[number];

export const CUISINES = [
  "South Indian",
  "North Indian",
  "Chinese",
  "Biryani",
  "Street Food",
  "Healthy",
  "Seafood",
  "Desserts",
] as const;

export const ORDER_STATUSES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export interface GeoPoint {
  lat: number;
  lng: number;
}

/** The slice of a user that the guardrails and the ETA model need. */
export interface Profile {
  userId: string;
  name: string;
  diet: Diet;
  allergens: Allergen[];
  /** Allergens the user stated that the dataset has no tag for. We cannot verify these. */
  otherAllergens: string[];
  city: string | null;
  area: string | null;
  addressLine: string | null;
  location: GeoPoint | null;
  budget: number | null;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  /** Sanitised description. The raw text never leaves the database. */
  description: string;
  injectionFlagged: boolean;
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
}

export interface Dish {
  id: string;
  restaurantId: string;
  name: string;
  /** Name without the "(Large)" style variant suffix, lower-cased. Used for search and "similar" lookups. */
  baseName: string;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: Allergen[];
  price: number;
  prepMinutes: number;
  rating: number;
}
