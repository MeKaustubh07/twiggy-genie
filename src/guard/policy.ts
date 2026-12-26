import type { Allergen, Diet, Dish, VegType } from "@/commerce/types";

/**
 * The safety policy. Pure functions, no I/O, no model involved.
 *
 * Every path that can put food in a cart (REST, MCP, Genie) calls `checkDish`, and
 * preview/place re-check the whole cart, so a prompt, an injected instruction or a
 * careless client cannot route around it.
 */

const DIET_ALLOWS: Record<Diet, (dish: Pick<Dish, "vegType" | "jainFriendly">) => boolean> = {
  veg: (d) => d.vegType === "veg",
  jain: (d) => d.vegType === "veg" && d.jainFriendly,
  eggetarian: (d) => d.vegType === "veg" || d.vegType === "egg",
  nonveg: () => true,
};

const DIET_LABEL: Record<Diet, string> = {
  veg: "vegetarian",
  jain: "Jain",
  eggetarian: "eggetarian",
  nonveg: "non-vegetarian",
};

const VEG_TYPE_LABEL: Record<VegType, string> = {
  veg: "vegetarian",
  egg: "contains egg",
  nonveg: "non-vegetarian",
};

/**
 * Defence in depth for mislabelled data: ingredients that are obvious from the dish
 * name count as allergens even if the tag list forgot them. Kept deliberately narrow
 * so it only ever adds certainty, never guesses.
 */
const NAME_IMPLIES: Array<[RegExp, Allergen]> = [
  [/\b(peanuts?|groundnuts?|chikki)\b/i, "peanut"],
  [/\b(prawns?|shrimps?|crabs?|lobsters?)\b/i, "shellfish"],
  [/\b(eggs?|omelette|anda)\b/i, "egg"],
  [/\b(paneer|cheese|rasmalai|custard|kulfi|lassi|makhani)\b/i, "dairy"],
  [/\b(cashews?|kaju|almonds?|badam|pista|walnuts?)\b/i, "tree_nut"],
  [/\b(soya?|tofu)\b/i, "soy"],
];

/** Declared allergens plus the ones implied by the egg flag and by the dish name. */
export function effectiveAllergens(dish: Pick<Dish, "name" | "vegType" | "allergens">): Allergen[] {
  const found = new Set<Allergen>(dish.allergens);
  if (dish.vegType === "egg") found.add("egg");
  for (const [pattern, allergen] of NAME_IMPLIES) if (pattern.test(dish.name)) found.add(allergen);
  return [...found];
}

export type ViolationCode = "DIET_VIOLATION" | "ALLERGEN_BLOCKED";

export interface Violation {
  code: ViolationCode;
  message: string;
  allergens?: Allergen[];
}

export interface DietProfile {
  diet: Diet;
  allergens: Allergen[];
}

/** Returns every reason this dish is unsafe for this person. Empty means safe. */
export function checkDish(profile: DietProfile, dish: Pick<Dish, "name" | "vegType" | "jainFriendly" | "allergens">): Violation[] {
  const violations: Violation[] = [];

  if (!DIET_ALLOWS[profile.diet](dish)) {
    const why =
      profile.diet === "jain" && dish.vegType === "veg"
        ? "is not Jain-friendly"
        : `is ${VEG_TYPE_LABEL[dish.vegType]}`;
    violations.push({
      code: "DIET_VIOLATION",
      message: `${dish.name} ${why}, which breaks the ${DIET_LABEL[profile.diet]} diet on this profile.`,
    });
  }

  const present = effectiveAllergens(dish);
  const hits = profile.allergens.filter((a) => present.includes(a));
  if (hits.length > 0) {
    violations.push({
      code: "ALLERGEN_BLOCKED",
      allergens: hits,
      message: `${dish.name} contains ${hits.map(allergenLabel).join(" and ")}, which is on this profile's allergen list.`,
    });
  }

  return violations;
}

export function isDishSafe(profile: DietProfile, dish: Pick<Dish, "name" | "vegType" | "jainFriendly" | "allergens">): boolean {
  return checkDish(profile, dish).length === 0;
}

export function allergenLabel(allergen: Allergen): string {
  return allergen === "tree_nut" ? "tree nuts" : allergen === "peanut" ? "peanuts" : allergen;
}

export function dietLabel(diet: Diet): string {
  return DIET_LABEL[diet];
}

/* ───────────── money ───────────── */

export type ReconfirmReason = "HIGH_VALUE" | "OVER_BUDGET";

/**
 * Which totals need a second explicit yes. `budget` is the cap the user stated for
 * this order if they gave one, otherwise the default budget on their profile.
 */
export function reconfirmReasons(total: number, budget: number | null, highValueThreshold: number): ReconfirmReason[] {
  const reasons: ReconfirmReason[] = [];
  if (total > highValueThreshold) reasons.push("HIGH_VALUE");
  if (budget !== null && total > budget) reasons.push("OVER_BUDGET");
  return reasons;
}
