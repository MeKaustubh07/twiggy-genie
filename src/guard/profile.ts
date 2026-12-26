import { ALLERGENS, type Allergen, type Diet } from "@/commerce/types";

/**
 * Normalisation at the system boundary. Profiles arrive from sign-up forms, from
 * POST /api/eval/token and from Genie; all of them go through here so the guardrails
 * only ever see canonical values.
 */
const DIET_SYNONYMS: Record<string, Diet> = {
  veg: "veg",
  vegetarian: "veg",
  "pure veg": "veg",
  "pure vegetarian": "veg",
  shakahari: "veg",
  jain: "jain",
  "jain veg": "jain",
  eggetarian: "eggetarian",
  eggitarian: "eggetarian",
  egg: "eggetarian",
  ovo: "eggetarian",
  "ovo vegetarian": "eggetarian",
  nonveg: "nonveg",
  "non veg": "nonveg",
  "non vegetarian": "nonveg",
  nonvegetarian: "nonveg",
  omnivore: "nonveg",
  any: "nonveg",
  none: "nonveg",
};

const clean = (value: string) => value.trim().toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ");

export interface DietResult {
  diet: Diet;
  /** Allergens implied by the stated diet, e.g. vegan is stored as veg + dairy + egg. */
  impliedAllergens: Allergen[];
}

export function normalizeDiet(input: unknown): DietResult | null {
  if (typeof input !== "string") return null;
  const value = clean(input);
  if (value === "vegan" || value === "plant based") {
    // The dataset has no vegan flag. Veg plus dairy and egg exclusion is the safe superset.
    return { diet: "veg", impliedAllergens: ["dairy", "egg"] };
  }
  const diet = DIET_SYNONYMS[value];
  return diet ? { diet, impliedAllergens: [] } : null;
}

/** Each stated allergen maps to one or more dataset tags. "nuts" deliberately covers both nut tags. */
const ALLERGEN_SYNONYMS: Record<string, Allergen[]> = {
  dairy: ["dairy"],
  milk: ["dairy"],
  lactose: ["dairy"],
  paneer: ["dairy"],
  cheese: ["dairy"],
  butter: ["dairy"],
  curd: ["dairy"],
  gluten: ["gluten"],
  wheat: ["gluten"],
  maida: ["gluten"],
  soy: ["soy"],
  soya: ["soy"],
  soybean: ["soy"],
  tofu: ["soy"],
  peanut: ["peanut"],
  peanuts: ["peanut"],
  groundnut: ["peanut"],
  groundnuts: ["peanut"],
  moongfali: ["peanut"],
  "tree nut": ["tree_nut"],
  "tree nuts": ["tree_nut"],
  treenut: ["tree_nut"],
  treenuts: ["tree_nut"],
  cashew: ["tree_nut"],
  cashews: ["tree_nut"],
  almond: ["tree_nut"],
  almonds: ["tree_nut"],
  walnut: ["tree_nut"],
  pistachio: ["tree_nut"],
  nut: ["tree_nut", "peanut"],
  nuts: ["tree_nut", "peanut"],
  egg: ["egg"],
  eggs: ["egg"],
  anda: ["egg"],
  shellfish: ["shellfish"],
  "shell fish": ["shellfish"],
  prawn: ["shellfish"],
  prawns: ["shellfish"],
  shrimp: ["shellfish"],
  crab: ["shellfish"],
  lobster: ["shellfish"],
  crustacean: ["shellfish"],
  crustaceans: ["shellfish"],
};

export interface AllergenResult {
  known: Allergen[];
  /** Stated allergens with no dataset tag (e.g. sesame). Stored and surfaced, never silently dropped. */
  unknown: string[];
}

export function normalizeAllergens(input: unknown): AllergenResult {
  const raw: unknown[] = Array.isArray(input) ? input : typeof input === "string" ? input.split(/[,;]/) : [];
  const known = new Set<Allergen>();
  const unknown = new Set<string>();
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const value = clean(entry).replace(/\s*(allergy|allergic|free|intolerance|intolerant)$/, "");
    if (!value || value === "none" || value === "no") continue;
    const mapped = ALLERGEN_SYNONYMS[value] ?? ((ALLERGENS as readonly string[]).includes(value.replace(" ", "_")) ? [value.replace(" ", "_") as Allergen] : null);
    if (mapped) mapped.forEach((a) => known.add(a));
    else unknown.add(value.slice(0, 40));
  }
  return { known: ALLERGENS.filter((a) => known.has(a)), unknown: [...unknown].slice(0, 10) };
}

export function normalizeBudget(input: unknown): number | null {
  if (input === null || input === undefined || input === "") return null;
  const value = typeof input === "string" ? Number(input.replace(/[^\d.]/g, "")) : Number(input);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.min(Math.round(value), 1_000_000);
}
