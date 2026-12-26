import { normalizeAllergens } from "@/guard/profile";
import type { Allergen } from "./types";

/**
 * Deterministic understanding of a food request, in English or Hinglish.
 *
 * No model is involved: this is a lexicon and a handful of patterns. It is used twice:
 * by search, so that free text such as "teekha veg under 300" still filters correctly,
 * and by Genie's ask-versus-act gate, which counts how many concrete slots a message
 * pins down before deciding whether a clarifying question is needed.
 */
export type Meal = "breakfast" | "lunch" | "dinner" | "snack" | "dessert";

export interface ParsedQuery {
  /** Content words left after filters and filler are removed: candidate dish or restaurant words. */
  terms: string[];
  cuisine: string | null;
  maxPrice: number | null;
  maxEtaMinutes: number | null;
  minSpice: number | null;
  maxSpice: number | null;
  vegOnly: boolean;
  jainOnly: boolean;
  excludeAllergens: Allergen[];
  quantity: number | null;
  meal: Meal | null;
  light: boolean;
  sort: "price" | "eta" | "rating" | null;
}

const CUISINE_WORDS: Array<[RegExp, string]> = [
  [/\bsouth[\s-]?indian\b|\budupi\b/, "South Indian"],
  [/\bnorth[\s-]?indian\b|\bpunjabi\b|\bmughlai\b/, "North Indian"],
  [/\b(indo[\s-]?)?chinese\b|\bchindian\b/, "Chinese"],
  [/\bstreet[\s-]?food\b/, "Street Food"],
  [/\bsea[\s-]?food\b/, "Seafood"],
  [/\bdesserts?\b|\bsweets?\b|\bmithai\b|\bmeetha\b|\bsweet dish\b/, "Desserts"],
  [/\bhealthy\b|\bhealth food\b|\bdiet food\b|\blow[\s-]?cal(orie)?\b/, "Healthy"],
];

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, dozen: 12, couple: 2,
  ek: 1, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, saat: 7, aath: 8, nau: 9, dus: 10, das: 10,
};

/** Hinglish and spelling variants folded into the words the catalogue uses. */
const WORD_ALIASES: Record<string, string> = {
  biriyani: "biryani", biryanis: "biryani", briyani: "biryani", biriyanis: "biryani",
  prawns: "prawn", shrimp: "prawn", shrimps: "prawn", jhinga: "prawn",
  noodle: "noodles", chowmein: "noodles", idly: "idli", idlis: "idli", dosai: "dosa", dose: "dosa", dosas: "dosa",
  vadai: "vada", wada: "vada", khichri: "khichdi", brownies: "brownie", murgh: "chicken", murga: "chicken",
  machli: "fish", machhi: "fish", anda: "egg", eggs: "egg", chawal: "rice", golgappa: "pani", puchka: "pani",
  panipuri: "pani", jamoon: "jamun", parantha: "paratha", parathas: "paratha", salads: "salad", rolls: "roll",
  thalis: "thali", salad: "salad", chats: "chaat", chat: "chaat",
};

/** Words that carry no search meaning. Includes Hinglish request filler. */
const STOP_WORDS = new Set(
  (
    "a an the some any something anything i me my we us our you your please plz pls kindly order get give bring send want wants need " +
    "would like love have having eat eating food foods dish dishes meal meals item items thing things for from of to in on at with and or " +
    "is are be it that this these those there here can could will shall should may might do does did let lets just only also too very really " +
    "so then now today tonight nice good great best tasty yummy delicious awesome amazing decent proper better top popular famous " +
    "restaurant restaurants place places hotel cafe option options suggest suggestion suggestions recommend recommended recommendation whatever " +
    "they them their what which who how about im am hungry starving craving feel feeling mood try find show search look looking " +
    "mujhe mujhko mereko hume humein chahiye chaiye chahie khana khaana khane kuch kuchh koi accha acha achha badhiya mast " +
    "mangwao mangao mangwa manga karo kardo kar de dedo dena dijiye bhej bhejo lao laao hai hain ho hoon tha thi ka ki ke ko se mein me par pe " +
    "aur ya bhi toh to na yaar bhai please ji zara thoda bahut wala wali vala abhi aaj kal raat din " +
    "under below above over less more than within upto up max maximum minimum min around about budget price cost rs inr rupees rupee bucks " +
    "minutes minute mins arrives arrive arriving delivery deliver delivered fast quick quickly asap soon jaldi time " +
    "no not without free allergic allergy allergies avoid bina nahi nahin " +
    "people persons person plate plates portion portions piece pieces serving servings qty quantity x office team friends family " +
    "make made makes add put more another extra again same swap replace change instead remove delete cancel it its one ones yes ok okay"
  ).split(/\s+/),
);

const firstMatch = (text: string, patterns: RegExp[]): RegExpExecArray | null => {
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match) return match;
  }
  return null;
};

export function normalizeText(input: string): string {
  return input
    .normalize("NFKC")
    .toLowerCase()
    .replace(/₹|\brs\.?(?=\s*\d)|\binr\b/g, " rs ")
    .replace(/[^a-z0-9\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseQuery(input: string): ParsedQuery {
  let text = normalizeText(input);
  const take = (pattern: RegExp) => {
    text = text.replace(pattern, " ").replace(/\s+/g, " ").trim();
  };

  /* price cap: "under 300", "below rs 250", "300 ke andar", "budget 400" */
  let maxPrice: number | null = null;
  const price = firstMatch(text, [
    /\b(?:under|below|less than|within|upto|up to|max(?:imum)?|not more than|no more than|budget(?: of| is)?|at most)\s*(?:rs\s*)?(\d{2,6})\b/,
    /\b(?:rs\s*)?(\d{2,6})\s*(?:rs|rupees?|bucks)?\s*(?:ke andar|ke under|se kam|tak|or less|or under|max|ya kam)\b/,
  ]);
  if (price) {
    maxPrice = Number(price[1]);
    take(new RegExp(price[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }

  /* ETA: "in 30 minutes", "within 20 min", "30 min mein" */
  let maxEtaMinutes: number | null = null;
  const eta = firstMatch(text, [
    /\b(?:in|within|under|arrives? in|delivered in|reach(?:es)? in)\s*(\d{1,3})\s*(?:min|mins|minutes?)\b/,
    /\b(\d{1,3})\s*(?:min|mins|minutes?)\s*(?:mein|me|ke andar|or less|max|tak)?\b/,
    /\b(half an hour|aadhe ghante)\b/,
  ]);
  if (eta) {
    maxEtaMinutes = /half|aadhe/.test(eta[0]) ? 30 : Number(eta[1]);
    take(new RegExp(eta[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }

  /* allergen exclusions: "no peanuts", "without dairy", "allergic to soy", "gluten free" */
  const excluded = new Set<Allergen>();
  const allergenPatterns = [
    /\b(?:no|without|free of|allergic to|allergy to|avoid|bina|minus|hold the)\s+([a-z]+(?:\s+nuts?)?)/g,
    /\b([a-z]+(?:\s+nut)?)[\s-]free\b/g,
    /\b([a-z]+)\s+(?:allergy|se allergy|nahi chahiye|mat dalna)\b/g,
  ];
  for (const pattern of allergenPatterns) {
    for (const match of text.matchAll(pattern)) {
      const { known } = normalizeAllergens([match[1]]);
      if (known.length) {
        known.forEach((a) => excluded.add(a));
        text = text.replace(match[0], " ");
      }
    }
  }

  /* spice */
  let minSpice: number | null = null;
  let maxSpice: number | null = null;
  if (/\b(less spicy|not (too |very |so )?spicy|non[\s-]?spicy|mild|bland|no spice|low spice|kam teekha|kam tikha|kam spicy|halka teekha|not hot)\b/.test(text)) {
    maxSpice = 2;
    take(/\b(less spicy|not (too |very |so )?spicy|non[\s-]?spicy|mild|bland|no spice|low spice|kam teekha|kam tikha|kam spicy|halka teekha|not hot)\b/g);
  } else if (/\bmedium[\s-]?(spicy|spice)?\b/.test(text) && /\bmedium\b/.test(text)) {
    minSpice = 2;
    maxSpice = 3;
    take(/\bmedium[\s-]?(spicy|spice)?\b/g);
  } else if (/\b(spicy|spiciest|teekha|tikha|teekhi|fiery|hot and spicy|chatpata|masaledar|jhaal)\b/.test(text)) {
    minSpice = 4;
    take(/\b(extra |very |super |bahut |zyada )?(spicy|spiciest|teekha|tikha|teekhi|fiery|hot and spicy|chatpata|masaledar|jhaal)\b/g);
  }

  /* diet words in the request itself */
  const jainOnly = /\bjain\b/.test(text);
  const nonVegMention = /\bnon[\s-]?veg(etarian)?\b/.test(text);
  take(/\bnon[\s-]?veg(etarian)?\b/g);
  const vegOnly = !nonVegMention && /\b(veg|vegetarian|veggie|shakahari|pure veg)\b/.test(text);
  take(/\b(jain|vegetarian|veggie|shakahari|pure veg)\b/g);

  /* cuisine */
  let cuisine: string | null = null;
  for (const [pattern, name] of CUISINE_WORDS) {
    if (pattern.test(text)) {
      cuisine = name;
      take(new RegExp(pattern.source, "g"));
      break;
    }
  }

  /* meal and style */
  let meal: Meal | null = null;
  if (/\b(breakfast|nashta|nasta)\b/.test(text)) meal = "breakfast";
  else if (/\blunch\b|\bdopahar\b/.test(text)) meal = "lunch";
  else if (/\bdinner\b|\bsupper\b|\braat ka khana\b/.test(text)) meal = "dinner";
  else if (/\bsnacks?\b|\bmunchies\b|\bevening bite\b/.test(text)) meal = "snack";
  if (cuisine === "Desserts") meal = "dessert";
  take(/\b(breakfast|nashta|nasta|lunch|dopahar|dinner|supper|snacks?|munchies)\b/g);
  const light = /\b(light|lite|halka|halki|not heavy|low oil)\b/.test(text) || cuisine === "Healthy";
  take(/\b(light|lite|halka|halki|not heavy|low oil)\b/g);

  /* sort hints */
  let sort: ParsedQuery["sort"] = null;
  if (/\b(cheap|cheapest|sasta|sabse sasta|budget friendly|affordable|inexpensive)\b/.test(text)) sort = "price";
  else if (/\b(fastest|quickest|asap|jaldi|sabse jaldi|quick|fast)\b/.test(text)) sort = "eta";
  else if (/\b(top rated|best rated|highest rated|best)\b/.test(text)) sort = "rating";
  take(/\b(cheap|cheapest|sasta|sabse sasta|budget friendly|affordable|inexpensive|fastest|quickest|top rated|best rated|highest rated)\b/g);

  /* quantity: "for two", "2 plates", "10 paneer biryanis", "do plate". A bare trailing number is a restaurant number, not a quantity. */
  let quantity: number | null = null;
  const toNumber = (token: string) => (token === "do" ? 2 : /^\d+$/.test(token) ? Number(token) : NUMBER_WORDS[token]);
  const qty = firstMatch(text, [
    /\bfor\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\b(?!\s*(?:rs|min))/,
    /\b(\d{1,2})\s*(?:x|plates?|portions?|pieces?|servings?|people|persons?|nos)\b/,
    /\b(one|two|three|four|five|six|seven|eight|nine|ten|ek|teen|char|chaar|paanch|panch|dus|das|dozen|couple)\b/,
    /\b(do)\s+plates?\b/,
  ]);
  if (qty) quantity = toNumber(qty[1]) ?? null;
  if (quantity === null) {
    for (const match of text.matchAll(/\b(\d{1,2})\s+([a-z]+)/g)) {
      const next = WORD_ALIASES[match[2]] ?? match[2];
      if (!STOP_WORDS.has(next)) {
        quantity = Number(match[1]);
        text = text.replace(match[0], ` ${match[2]}`);
        break;
      }
    }
  }
  if (quantity !== null && (quantity <= 0 || quantity > 50)) quantity = null;

  const terms: string[] = [];
  for (const rawToken of text.split(/[\s-]+/)) {
    if (!rawToken) continue;
    const token = WORD_ALIASES[rawToken] ?? rawToken;
    if (STOP_WORDS.has(token) || token in NUMBER_WORDS) continue;
    if (/^\d+$/.test(token)) {
      terms.push(token); // may be part of a restaurant name such as "Dosa Junction 7"
      continue;
    }
    if (token === "veg" || token.length < 2) continue;
    if (!terms.includes(token)) terms.push(token);
  }

  return {
    terms,
    cuisine,
    maxPrice,
    maxEtaMinutes,
    minSpice,
    maxSpice,
    vegOnly,
    jainOnly,
    excludeAllergens: [...excluded],
    quantity,
    meal,
    light,
    sort,
  };
}

/** How many concrete things a request pins down. Zero means there is nothing to search for. */
export function slotCount(parsed: ParsedQuery): number {
  const wordTerms = parsed.terms.filter((t) => !/^\d+$/.test(t));
  return (
    (wordTerms.length > 0 ? 1 : 0) +
    (parsed.cuisine ? 1 : 0) +
    (parsed.meal ? 1 : 0) +
    (parsed.maxPrice !== null ? 1 : 0) +
    (parsed.minSpice !== null || parsed.maxSpice !== null ? 1 : 0) +
    (parsed.jainOnly || parsed.vegOnly ? 1 : 0) +
    (parsed.light ? 1 : 0)
  );
}
