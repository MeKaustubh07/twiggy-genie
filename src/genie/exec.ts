import { recordGuardEvent } from "@/guard/audit";
import { normalizeToolArguments } from "@/mcp/normalize";
import type { ToolOutcome, Toolbox } from "./tools";
import type { GenieEvent, GenieState, PreviewCard, ShownDish, TraceEntry } from "./types";

type Json = Record<string, unknown>;

export interface TurnContext {
  userId: string;
  message: string;
  state: GenieState;
  toolbox: Toolbox;
  trace: TraceEntry[];
  /** Set by the gate alone, when this turn's message is a plain yes to a preview shown in an earlier turn. */
  userSaidYes: boolean;
  /** True once any cart-changing tool has succeeded in this turn. */
  cartChanged: boolean;
  orderPlaced: boolean;
  /**
   * Set when a search in this turn found nothing the user can have of what they asked for.
   * "blocked": it exists but their diet or allergens rule it out. "no_match": it is not on any menu nearby.
   * While set, nothing may be added to the cart: Genie has to offer the alternatives and ask.
   */
  askFirst?: "blocked" | "no_match" | null;
  /** Close restaurant names from this turn's last search, when the name the user gave matched nothing. */
  didYouMean?: string[];
}

const CART_TOOLS = new Set(["add_to_cart", "update_cart_item", "clear_cart", "view_cart"]);
const MUTATIONS = new Set(["add_to_cart", "update_cart_item", "clear_cart"]);
const GUARD_CODES = new Set(["ALLERGEN_BLOCKED", "DIET_VIOLATION", "RESTAURANT_CLOSED", "OUT_OF_DELIVERY_AREA", "RECONFIRMATION_REQUIRED", "CONFIRMATION_REQUIRED", "CONFIRMATION_EXPIRED", "CART_CHANGED"]);
const STALE_PREVIEW = new Set(["CONFIRMATION_INVALID", "CONFIRMATION_EXPIRED", "CONFIRMATION_USED", "CART_CHANGED", "CART_EMPTY"]);
const rupees = (n: unknown) => `₹${Number(n).toLocaleString("en-IN")}`;

/**
 * The only way either planner (the model or the rules) can touch a tool. Three things are
 * decided here, in code, whatever the planner asked for:
 *   - place_order runs only when the gate saw the user's yes AND the confirmation question
 *     was what Genie asked in the turn just before, and always with the confirmation id
 *     from session state (never the planner's).
 *   - a spending cap the user stated in chat is forced onto preview_order.
 *   - no silent substitution: if what the user asked for is unavailable to them, nothing is
 *     added in that turn. The planner has to offer the alternatives and wait for a choice.
 *   - any cart change invalidates the preview the user was looking at.
 */
export async function* exec(ctx: TurnContext, name: string, rawArgs: Json = {}): AsyncGenerator<GenieEvent, ToolOutcome> {
  let args = normalizeToolArguments(name, rawArgs);
  const id = `t${ctx.state.turn}-${ctx.trace.length + 1}`;
  const entry: TraceEntry = { id, name, args };

  if (name === "place_order") {
    const pending = ctx.state.pending;
    const asked = ctx.state.asked;
    const allowed = ctx.userSaidYes && pending !== null && asked?.kind === "confirm" && asked.turn === ctx.state.turn - 1;
    if (!allowed) {
      const error = { code: "CONFIRMATION_REQUIRED", message: "Not placed. The user has not said yes to a preview yet. Show the preview_order summary and ask them to confirm." };
      await recordGuardEvent(ctx.userId, "PLACE_WITHOUT_USER_YES", { turn: ctx.state.turn, had_preview: pending !== null });
      entry.args = {};
      Object.assign(entry, { ok: false, code: error.code, summary: error.message, ms: 0 });
      ctx.trace.push(entry);
      yield { type: "tool_call", id, name, args: {} };
      yield { type: "tool_result", id, name, ok: false, code: error.code, summary: error.message, ms: 0 };
      yield { type: "guard", kind: "PLACE_WITHOUT_USER_YES", message: "Genie blocked an attempt to place an order without your yes." };
      return { ok: false, data: {}, error, ms: 0 };
    }
    args = { confirmation_id: pending.confirmationId, ...(pending.stage === "second" ? { reconfirmed: true } : {}) };
    entry.args = { confirmation_id: "(held by Genie)", ...(pending.stage === "second" ? { reconfirmed: true } : {}) };
  }
  if (name === "add_to_cart" && ctx.askFirst) {
    const why = ctx.askFirst === "blocked" ? "it is ruled out by their diet or allergens" : "it is not on a menu that delivers to them";
    const error = { code: "ASK_FIRST", message: `Not added. What the user asked for is unavailable (${why}), and choosing a different dish is their decision, not yours. Say why in one line, offer the alternatives from the search, and add one only after they pick it.` };
    Object.assign(entry, { ok: false, code: error.code, summary: "Held back: Genie asks before substituting a different dish.", ms: 0 });
    ctx.trace.push(entry);
    yield { type: "tool_call", id, name, args: entry.args };
    yield { type: "tool_result", id, name, ok: false, code: error.code, summary: String(entry.summary), ms: 0 };
    return { ok: false, data: {}, error, ms: 0 };
  }
  if (name === "preview_order" && ctx.state.maxTotal !== null) {
    const asked = typeof args.max_total === "number" ? args.max_total : Infinity;
    args.max_total = Math.min(asked, ctx.state.maxTotal);
    entry.args = args;
  }

  ctx.trace.push(entry);
  yield { type: "tool_call", id, name, args: entry.args };
  const outcome = await ctx.toolbox.call(name, args);
  const d = outcome.data;

  if (outcome.ok) {
    if (MUTATIONS.has(name)) {
      ctx.state.pending = null;
      ctx.state.offer = null;
      ctx.state.asked = null;
      ctx.cartChanged = true;
      ctx.state.wantedQuantity = null;
      if (name === "clear_cart") Object.assign(ctx.state, { clarified: false, maxTotal: null });
    }
    if (name === "search_restaurants") {
      ctx.state.shown = shownFromSearch(d);
      const direct = (d.restaurants as Json[]).some((r) => r.is_open && r.delivers_to_you && (r.matching_dishes as Json[]).length > 0);
      // Close names stay on offer through a later empty search in the same turn; only a real match clears them.
      const near = ((d.did_you_mean as Json[]) ?? []).slice(0, 3).map((n) => String(n.name));
      if (direct) ctx.didYouMean = [];
      else if (near.length > 0) ctx.didYouMean = near;
      // "blocked" sticks for the whole turn; "no_match" is lifted if a later search does find what was asked for.
      if (!direct && d.hidden_for_your_safety) ctx.askFirst = "blocked";
      else if (!direct && d.alternatives && ctx.askFirst !== "blocked") ctx.askFirst = "no_match";
      else if (direct && ctx.askFirst === "no_match") ctx.askFirst = null;
    }
    if (name === "get_menu") ctx.state.shown = shownFromMenu(d);
    if (name === "preview_order") {
      ctx.state.pending = {
        confirmationId: String(d.confirmation_id),
        total: Number(d.total),
        summary: String(d.summary),
        expiresAt: String(d.expires_at),
        previewTurn: ctx.state.turn,
        stage: "first",
        reasons: (d.second_confirmation_reasons as string[]) ?? [],
      };
      ctx.state.offer = null;
      ctx.state.asked = { kind: "confirm", turn: ctx.state.turn };
      const { confirmation_id: _id, next_step: _next, ...card } = d;
      yield { type: "preview", preview: card as unknown as PreviewCard, second: false };
    }
    if (name === "place_order") {
      Object.assign(ctx.state, { pending: null, lastOrderId: String(d.order_id), maxTotal: null, clarified: false, shown: [], offer: null, asked: null });
      ctx.orderPlaced = true;
    }
    if (name === "place_order" || name === "track_order" || name === "cancel_order") yield { type: "order", order: d as never };
    if (CART_TOOLS.has(name) && d.cart) yield { type: "cart", cart: d.cart as never };
    if (name === "place_order") yield { type: "cart", cart: emptyCart() as never };
  } else if (outcome.error) {
    const code = outcome.error.code;
    if (name === "place_order" && code === "RECONFIRMATION_REQUIRED" && ctx.state.pending) {
      ctx.state.pending.stage = "second";
      ctx.state.asked = { kind: "confirm", turn: ctx.state.turn };
    } else if (name === "place_order" && STALE_PREVIEW.has(code)) ctx.state.pending = null;
    if (name === "add_to_cart" && code === "CART_RESTAURANT_MISMATCH") {
      // The question on the table is now "replace your cart?". A yes must answer that, not an older preview.
      const dishId = String(args.dish_id);
      const quantity = Number.isFinite(Number(args.quantity)) && Number(args.quantity) >= 1 ? Math.round(Number(args.quantity)) : 1;
      ctx.state.offer = { dish_id: dishId, quantity, name: ctx.state.shown.find((s) => s.dish_id === dishId)?.name ?? dishId };
      ctx.state.asked = { kind: "offer", turn: ctx.state.turn };
    }
    if (GUARD_CODES.has(code)) yield { type: "guard", kind: code, message: outcome.error.message };
  }

  const summary = summarize(name, outcome);
  Object.assign(entry, { ok: outcome.ok, code: outcome.error?.code, summary, ms: outcome.ms });
  yield { type: "tool_result", id, name, ok: outcome.ok, code: outcome.error?.code, summary, ms: outcome.ms };
  return outcome;
}

const emptyCart = () => ({ is_empty: true, restaurant: null, items: [], item_count: 0, subtotal: 0, delivery_fee: 0, total: 0, prep_minutes: null, travel_minutes: null, eta_minutes: null, delivery_address: "", budget: { limit: null, over_budget: false, remaining: null }, needs_second_confirmation: false, issues: [] });

function dishesOf(restaurants: Json[]): ShownDish[] {
  const shown: ShownDish[] = [];
  // One dish per restaurant first, so the options a user sees are genuinely different places.
  for (let depth = 0; depth < 3 && shown.length < 6; depth++) {
    for (const r of restaurants) {
      const dish = (r.matching_dishes as Json[])[depth];
      if (!dish || shown.length >= 6) continue;
      shown.push({ dish_id: String(dish.dish_id), name: String(dish.name), price: Number(dish.price), spice_level: Number(dish.spice_level), restaurant_id: String(r.restaurant_id), restaurant_name: String(r.name) });
    }
  }
  return shown;
}

function shownFromSearch(d: Json): ShownDish[] {
  const direct = dishesOf((d.restaurants as Json[]).filter((r) => r.is_open && r.delivers_to_you));
  if (direct.length > 0) return direct;
  const alternatives = d.alternatives as { restaurants: Json[] } | null;
  return alternatives ? dishesOf(alternatives.restaurants) : [];
}

function shownFromMenu(d: Json): ShownDish[] {
  const restaurant = d.restaurant as Json;
  const dishes = d.dishes as Json[];
  const recommended = (d.recommended_dish_ids as string[]).map((id) => dishes.find((x) => x.dish_id === id)).filter((x): x is Json => Boolean(x));
  return (recommended.length ? recommended : dishes.filter((x) => x.safe_for_you)).slice(0, 6).map((dish) => ({
    dish_id: String(dish.dish_id),
    name: String(dish.name),
    price: Number(dish.price),
    spice_level: Number(dish.spice_level),
    restaurant_id: String(restaurant.restaurant_id),
    restaurant_name: String(restaurant.name),
  }));
}

function summarize(name: string, outcome: ToolOutcome): string {
  if (!outcome.ok) return `${outcome.error?.code}: ${outcome.error?.message}`.slice(0, 220);
  const d = outcome.data;
  const cart = d.cart as Json | undefined;
  switch (name) {
    case "search_restaurants": {
      const hits = d.restaurants as Json[];
      const hidden = d.hidden_for_your_safety as { dishes_hidden: number } | null;
      const top = hits[0] ? `top: ${hits[0].name}` : d.alternatives ? "no direct match, alternatives offered" : "nothing found";
      return `${d.total_matches} matching dishes · ${top}${hidden ? ` · ${hidden.dishes_hidden} hidden for your safety` : ""}`;
    }
    case "get_menu":
      return `${(d.restaurant as Json).name}: ${d.safe_dish_count} of ${d.dish_count} dishes are safe for you`;
    case "add_to_cart":
      return `+${(d.added as Json).quantity_added} ${(d.added as Json).name} · cart ${rupees(cart?.total)}`;
    case "update_cart_item":
    case "clear_cart":
    case "view_cart":
      return cart?.is_empty ? "cart is empty" : `${cart?.item_count} item(s) · ${rupees(cart?.total)}`;
    case "preview_order":
      return `${rupees(d.total)} · ~${d.eta_minutes} min · confirmation held by Genie${d.requires_second_confirmation ? " · needs a second yes" : ""}`;
    case "place_order":
      return `${d.order_id} placed · ${rupees(d.total)}`;
    case "track_order":
    case "cancel_order":
      return `${d.order_id}: ${d.status}`;
    case "list_orders":
      return `${(d.orders as Json[]).length} order(s)`;
    default:
      return "ok";
  }
}
