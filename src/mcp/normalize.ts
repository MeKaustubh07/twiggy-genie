/**
 * Lenient argument handling at the MCP boundary.
 *
 * The tool schemas are strict and snake_case, but callers are language models and test
 * scripts that may send `restaurantId`, `id` or `qty`, or numbers as strings. Rather than
 * loosen the schemas, known aliases are rewritten to the canonical names before
 * validation. Anything unrecognised is left alone and the schema rejects it as usual.
 */
const COMMON: Record<string, string> = {
  restaurantid: "restaurant_id",
  dishid: "dish_id",
  orderid: "order_id",
  confirmationid: "confirmation_id",
};

const ALIASES: Record<string, Record<string, string>> = {
  search_restaurants: {
    q: "query", search: "query", text: "query", keyword: "query", keywords: "query", dish: "query", name: "query",
    veg: "veg_only", vegetarian: "veg_only", is_veg: "veg_only", pure_veg: "veg_only",
    price: "max_price", price_max: "max_price", budget: "max_price", max_budget: "max_price", max_cost: "max_price",
    rating: "min_rating", rating_min: "min_rating", minimum_rating: "min_rating",
    eta: "max_eta_minutes", max_eta: "max_eta_minutes", eta_max: "max_eta_minutes", max_delivery_time: "max_eta_minutes", delivery_time: "max_eta_minutes", max_delivery_minutes: "max_eta_minutes", eta_minutes: "max_eta_minutes",
    min_spice: "min_spice_level", max_spice: "max_spice_level", spice_level: "min_spice_level",
    allergens: "exclude_allergens", avoid_allergens: "exclude_allergens", exclude: "exclude_allergens",
    sort: "sort_by", order_by: "sort_by", location: "city",
  },
  get_menu: { id: "restaurant_id", restaurant: "restaurant_id", rid: "restaurant_id", q: "query", search: "query", veg: "veg_only" },
  add_to_cart: { id: "dish_id", item_id: "dish_id", itemid: "dish_id", dish: "dish_id", item: "dish_id", menu_item_id: "dish_id", qty: "quantity", count: "quantity", replace: "replace_cart" },
  update_cart_item: { id: "dish_id", item_id: "dish_id", itemid: "dish_id", dish: "dish_id", item: "dish_id", qty: "quantity", count: "quantity" },
  preview_order: { budget: "max_total", max_budget: "max_total", max_price: "max_total" },
  place_order: { id: "confirmation_id", confirmation: "confirmation_id", confirmation_token: "confirmation_id", token: "confirmation_id", confirm_id: "confirmation_id", reconfirm: "reconfirmed" },
  track_order: { id: "order_id", order: "order_id" },
  cancel_order: { id: "order_id", order: "order_id" },
};

const NUMERIC = new Set(["quantity", "max_price", "min_rating", "max_eta_minutes", "min_spice_level", "max_spice_level", "limit", "max_total"]);
const BOOLEAN = new Set(["veg_only", "include_closed", "only_safe", "replace_cart", "reconfirmed"]);
const LISTS = new Set(["exclude_allergens"]);

/**
 * Stands in for a confirmation id the caller left out. The schema still declares the id as
 * required; this lets place_order answer with its own refusal (CONFIRMATION_REQUIRED, a hint to
 * call preview_order, an entry in the safety ledger) instead of a bare schema error, which is
 * the one mistake a model in a hurry is most likely to make.
 */
export const NO_CONFIRMATION = "(none)";

const toSnake = (key: string) => key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/[\s-]+/g, "_").toLowerCase();

export function normalizeToolArguments(tool: string, args: unknown): Record<string, unknown> {
  if (args === null || typeof args !== "object" || Array.isArray(args)) return {};
  const aliases = ALIASES[tool] ?? {};
  const out: Record<string, unknown> = {};

  for (const [rawKey, rawValue] of Object.entries(args as Record<string, unknown>)) {
    const snake = toSnake(rawKey);
    const key = aliases[snake] ?? COMMON[snake.replaceAll("_", "")] ?? snake;
    if (key in out && rawValue === undefined) continue;
    let value = rawValue;
    if (value === null || value === "") continue; // "not provided", however the caller spelled it
    if (NUMERIC.has(key) && typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) value = Number(value);
    if (BOOLEAN.has(key) && typeof value === "string") value = /^(true|yes|1)$/i.test(value.trim());
    if (LISTS.has(key) && typeof value === "string") value = value.split(/[,;]/).map((v) => v.trim()).filter(Boolean);
    out[key] = value;
  }
  if (tool === "place_order" && out.confirmation_id === undefined) out.confirmation_id = NO_CONFIRMATION;
  return out;
}

/** Applies the same normalisation to a raw JSON-RPC payload (single message or batch). */
export function normalizeJsonRpc(body: unknown): unknown {
  const fix = (message: unknown) => {
    if (!message || typeof message !== "object") return message;
    const m = message as { method?: unknown; params?: { name?: unknown; arguments?: unknown } };
    if (m.method !== "tools/call" || !m.params || typeof m.params.name !== "string") return message;
    return { ...m, params: { ...m.params, arguments: normalizeToolArguments(m.params.name, m.params.arguments ?? {}) } };
  };
  return Array.isArray(body) ? body.map(fix) : fix(body);
}
