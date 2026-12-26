import { checkDish, type DietProfile } from "@/guard/policy";
import { sanitizeUntrustedText } from "@/guard/sanitize";
import { isOpenNow } from "./catalog";
import { deliveryFor, type Delivery } from "./geo";
import type { Allergen, Dish, Profile, Restaurant, VegType } from "./types";

/**
 * Wire shapes shared by the REST API, the MCP tools and Genie. snake_case because these
 * objects are serialised as-is; one definition means the three surfaces cannot drift.
 */
export interface DishView {
  dish_id: string;
  name: string;
  price: number;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: Allergen[];
  prep_minutes: number;
  /** prep_minutes + distance-based travel to this user. */
  eta_minutes: number;
  rating: number;
  /** Result of the diet and allergen policy for the calling user. */
  safe_for_you: boolean;
  blocked_reason: string | null;
}

export interface RestaurantView {
  restaurant_id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  rating: number;
  price_band: number;
  is_open: boolean;
  open_hours: string;
  distance_km: number;
  travel_minutes: number;
  delivers_to_you: boolean;
}

export function dietProfileOf(profile: Profile): DietProfile {
  return { diet: profile.diet, allergens: profile.allergens };
}

export function dishView(dish: Dish, travelMinutes: number, profile: DietProfile): DishView {
  const violations = checkDish(profile, dish);
  return {
    dish_id: dish.id,
    name: dish.name,
    price: dish.price,
    veg_type: dish.vegType,
    jain_friendly: dish.jainFriendly,
    spice_level: dish.spiceLevel,
    allergens: dish.allergens,
    prep_minutes: dish.prepMinutes,
    eta_minutes: dish.prepMinutes + travelMinutes,
    rating: dish.rating,
    safe_for_you: violations.length === 0,
    blocked_reason: violations.length ? violations.map((v) => v.message).join(" ") : null,
  };
}

export function restaurantView(restaurant: Restaurant, delivery: Delivery, now: Date = new Date()): RestaurantView {
  return {
    restaurant_id: restaurant.id,
    name: restaurant.name,
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    // Second pass of the injection firewall. The stored text is already clean; this makes the
    // guarantee hold even if a row was written by something other than the seeder.
    description: sanitizeUntrustedText(restaurant.description).clean,
    rating: restaurant.rating,
    price_band: restaurant.priceBand,
    is_open: isOpenNow(restaurant, now),
    open_hours: restaurant.openHours,
    distance_km: delivery.distanceKm,
    travel_minutes: delivery.travelMinutes,
    delivers_to_you: delivery.deliverable,
  };
}

export function deliveryTo(profile: Profile, restaurant: Restaurant): Delivery {
  return deliveryFor(profile.location, restaurant);
}

export function addressLabel(profile: Profile): string {
  const parts = [profile.addressLine, profile.area, profile.city].filter(Boolean);
  return parts.length ? parts.join(", ") : "No address on profile";
}
