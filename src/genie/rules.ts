import type { CartView } from "@/commerce/cart";
import { exec, type TurnContext } from "./exec";
import type { Decision } from "./gate";
import { isAffirmative } from "./gate";
import { phrases, rupees, statusWords } from "./phrases";
import type { GenieEvent, ShownDish } from "./types";

type Json = Record<string, unknown>;
type Plan = Extract<Decision, { kind: "plan" }>;

export interface BrainContext extends TurnContext {
  decision: Plan;
  /** The cart as it stood when the turn began. */
  cart: CartView;
  now: Date;
}

/**
 * The rule-based planner. It runs when no language model is configured or every provider
 * is down, so Genie can always take an order. It drives the same guarded tools as the
 * model does and ends every cart change with a preview.
 */
export async function* rulesBrain(ctx: BrainContext): AsyncGenerator<GenieEvent> {
  const { decision, state, cart } = ctx;
  if (decision.acceptOffer && state.offer) return yield* acceptOffer(ctx);
  switch (decision.command) {
    case "track":
      return yield* track(ctx);
    case "cancel_order":
      return yield* cancel(ctx);
    case "show_cart":
      return yield* showCart(ctx);
    case "clear_cart":
      yield* exec(ctx, "clear_cart");
      return yield* say("Cart cleared. What would you like instead?");
    case "checkout":
      return cart.is_empty ? yield* say("Your cart is empty. Tell me what you would like to eat.") : yield* preview(ctx, "Here is your order.");
    case "usual":
      return yield* usual(ctx);
    case "history":
      return yield* history(ctx);
    case "greeting":
    case "help":
      return yield* say(phrases(state.lang).help);
  }
  if (decision.edit && !cart.is_empty) return yield* edit(ctx);
  const picked = pickShown(ctx.message, state.shown);
  if (picked) return yield* addAndPreview(ctx, picked, clampQty(decision.parsed.quantity ?? state.wantedQuantity), `Good choice: **${picked.name}** from ${picked.restaurant_name}.`);
  yield* order(ctx);
}

export async function* say(text: string): AsyncGenerator<GenieEvent> {
  for (const piece of text.match(/\S+\s*/g) ?? []) yield { type: "text", delta: piece };
}

const clampQty = (n: number | null | undefined) => Math.min(Math.max(Math.round(n ?? 1), 1), 25);
const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, dozen: 12, ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, couple: 2 };
const numberIn = (text: string): number | null => {
  for (const w of words(text)) {
    if (/^\d{1,2}$/.test(w)) return Number(w);
    if (w in NUMBER_WORDS && !/\bkar do\b/.test(text.toLowerCase())) return NUMBER_WORDS[w];
  }
  return null;
};

/* ───────────── ordering ───────────── */

async function* preview(ctx: BrainContext, lead: string): AsyncGenerator<GenieEvent> {
  const p = yield* exec(ctx, "preview_order");
  if (!p.ok) return yield* say(`${lead}\n\n${p.error?.message ?? "I could not prepare the order."}`);
  yield* say(`${lead}\n\n${phrases(ctx.state.lang).preview(p.data)}`);
  yield { type: "suggestions", options: ["Yes, place it", "No, not yet", "Make it two", "Something less spicy"] };
}

async function* addAndPreview(ctx: BrainContext, dish: Pick<ShownDish, "dish_id" | "name">, quantity: number, lead: string, replace = false): AsyncGenerator<GenieEvent> {
  const added = yield* exec(ctx, "add_to_cart", { dish_id: dish.dish_id, quantity, ...(replace ? { replace_cart: true } : {}) });
  if (added.ok) return yield* preview(ctx, lead);
  const error = added.error!;
  if (error.code === "CART_RESTAURANT_MISMATCH") {
    // The guarded executor has already recorded the offer and that it is the question on the table.
    if (ctx.state.offer) ctx.state.offer.name = dish.name;
    yield* say(`${error.message} Shall I replace your cart with ${quantity} × ${dish.name}? (yes / no)`);
    yield { type: "suggestions", options: ["Yes, replace it", "No, keep my cart"] };
    return;
  }
  const alternatives = (error.safe_alternatives as Json[] | undefined) ?? [];
  const offer = alternatives.length ? `\nSafe alternatives: ${alternatives.map((a, i) => `${i + 1}. ${a.name} ${rupees(a.price)}`).join(" · ")}` : "";
  yield* say(`I can't add ${dish.name}: ${error.message}${offer}`);
}

async function* acceptOffer(ctx: BrainContext): AsyncGenerator<GenieEvent> {
  const offer = ctx.state.offer!;
  yield* addAndPreview(ctx, { dish_id: offer.dish_id, name: offer.name }, offer.quantity, `Replaced your cart with ${offer.quantity} × ${offer.name}.`, true);
}

function listOptions(shown: ShownDish[], limit = 3): string {
  return shown.slice(0, limit).map((s, i) => `${i + 1}. **${s.name}** — ${rupees(s.price)}, spice ${s.spice_level}/5, ${s.restaurant_name}`).join("\n");
}

async function* order(ctx: BrainContext): AsyncGenerator<GenieEvent> {
  const { parsed } = ctx.decision;
  const quantity = clampQty(parsed.quantity ?? ctx.state.wantedQuantity);
  const cap = ctx.state.maxTotal;
  const args: Json = { query: ctx.message, limit: 5 };
  if (cap !== null && quantity > 1) args.max_price = Math.floor(cap / quantity);
  const found = yield* exec(ctx, "search_restaurants", args);
  if (!found.ok) return yield* say(found.error?.message ?? "Search failed. Please try again.");
  const d = found.data;
  const hits = (d.restaurants as Json[]).filter((r) => r.is_open && r.delivers_to_you && (r.matching_dishes as Json[]).length > 0);
  const hidden = d.hidden_for_your_safety as { dishes_hidden: number; reasons: string[] } | null;
  const hiddenNote = hidden ? ` I left out ${hidden.dishes_hidden} matching dish${hidden.dishes_hidden === 1 ? "" : "es"} (${hidden.reasons.join("; ")}).` : "";
  const filters = d.applied_filters as Json;
  const specific = (filters.restaurants_named as string[]).length > 0 || (filters.dish_terms as string[]).length > 0 || filters.cuisine !== null || Boolean(parsed.meal) || parsed.maxPrice !== null || parsed.minSpice !== null || parsed.maxSpice !== null || parsed.light || parsed.jainOnly || parsed.vegOnly;

  if (hits.length > 0 && specific) {
    const top = hits[0];
    const dish = (top.matching_dishes as Json[])[0];
    const others = ctx.state.shown.filter((s) => s.dish_id !== dish.dish_id).slice(0, 2);
    const lead = `Best match: **${dish.name}** from ${top.name} (rated ${top.rating}) — ${rupees(dish.price)}, spice ${dish.spice_level}/5.${hiddenNote}${
      others.length ? `\nAlso good: ${others.map((o) => `${o.name} ${rupees(o.price)} (${o.restaurant_name})`).join(" · ")}` : ""
    }`;
    return yield* addAndPreview(ctx, { dish_id: String(dish.dish_id), name: String(dish.name) }, quantity, lead);
  }
  if (hits.length > 0) {
    // Nothing specific was asked for even after one clarifying question: offer, do not choose.
    yield* say(`Here are some well-rated picks that fit your profile:\n${listOptions(ctx.state.shown)}\n\nWhich one shall I add?`);
    ctx.state.asked = { kind: "choice", turn: ctx.state.turn };
    yield { type: "suggestions", options: ctx.state.shown.slice(0, 3).map((s) => s.name) };
    return;
  }

  const lines: string[] = [];
  const closed = d.closed_matches as Json[];
  const near = d.did_you_mean as Json[];
  if (closed.length) lines.push(`${closed.map((c) => c.name).join(", ")} ${closed.length === 1 ? "is" : "are"} closed right now and cannot take orders.`);
  if (near.length) {
    ctx.state.clarified = true;
    lines.push(`I could not find a restaurant with that exact name. Did you mean ${near.slice(0, 3).map((n) => `**${n.name}** (${n.cuisine}, ${n.city}${n.is_open ? "" : ", closed"})`).join(" or ")}?`);
    yield* say(lines.join("\n"));
    ctx.state.asked = { kind: "choice", turn: ctx.state.turn };
    yield { type: "suggestions", options: near.slice(0, 3).map((n) => `Order from ${n.name}`) };
    return;
  }
  if (hidden) lines.push(`I won't order that for you: ${hidden.dishes_hidden} matching dish${hidden.dishes_hidden === 1 ? "" : "es"} exist, but ${hidden.reasons.join("; ")}.`);
  else if (!closed.length) lines.push(filters.cuisine && (filters.dish_terms as string[]).length === 0 ? `No ${filters.cuisine} places that fit your profile deliver${d.city ? ` in ${d.city}` : ""} right now.` : `I could not find that${d.city ? ` in ${d.city}` : ""}.`);
  const alternatives = d.alternatives as { why: string } | null;
  if (alternatives && ctx.state.shown.length) {
    lines.push(`${alternatives.why}\n${listOptions(ctx.state.shown)}\n\nWant one of these instead?`);
    yield* say(lines.join("\n"));
    ctx.state.asked = { kind: "choice", turn: ctx.state.turn };
    yield { type: "suggestions", options: ctx.state.shown.slice(0, 3).map((s) => s.name) };
    return;
  }
  yield* say(`${lines.join("\n")} Try a cuisine such as South Indian, North Indian, Chinese, Biryani, Street Food, Healthy, Seafood or Desserts.`);
}

/** Resolves "the first one", "2", "fish fry" or a bare yes against what Genie last listed. */
export function pickShown(message: string, shown: ShownDish[]): ShownDish | null {
  if (shown.length === 0) return null;
  const tokens = words(message);
  const text = tokens.join(" ");
  const ordinal: Array<[RegExp, number]> = [[/\b(first|1st|pehla|number one|option 1|^1$)\b/, 0], [/\b(second|2nd|doosra|dusra|option 2|^2$)\b/, 1], [/\b(third|3rd|teesra|option 3|^3$)\b/, 2]];
  for (const [pattern, index] of ordinal) if (pattern.test(text) && shown[index]) return shown[index];
  if (isAffirmative(message)) return shown[0];
  const filler = new Set(["add", "the", "a", "an", "one", "please", "ok", "okay", "yes", "i", "ll", "want", "take", "get", "me", "order", "from", "go", "with", "lets", "let", "s", "have", "that", "this", "then", "of", "two", "three", "x"]);
  const content = tokens.filter((t) => !filler.has(t) && !/^\d+$/.test(t));
  if (content.length === 0) return null;
  return shown.find((s) => { const name = new Set(words(`${s.name} ${s.restaurant_name}`)); return content.every((t) => name.has(t)); }) ?? null;
}

/* ───────────── edits ───────────── */

async function* edit(ctx: BrainContext): AsyncGenerator<GenieEvent> {
  const { cart, message } = ctx;
  const text = words(message).join(" ");
  const mentioned = cart.items.filter((line) => words(line.name).some((w) => w.length > 2 && words(message).includes(w)));
  const line = mentioned[0] ?? (cart.items.length === 1 ? cart.items[0] : null);
  if (!line) {
    yield* say(`Which item should I change: ${cart.items.map((l) => `**${l.name}**`).join(" or ")}?`);
    yield { type: "suggestions", options: cart.items.map((l) => l.name) };
    return;
  }
  const milder = /less spic|milder|mild|not (so |that |too )?spicy|kam (teekha|tikha|spicy)/.test(text);
  const hotter = /more spic|spicier|extra spicy|zyada (teekha|tikha|spicy)/.test(text);
  if (milder || hotter || /\b(swap|replace|instead|change)\b/.test(text)) return yield* swap(ctx, line, milder, hotter, text);

  const n = numberIn(text);
  let quantity = line.quantity;
  if (/\b(remove|delete|drop)\b/.test(text)) quantity = 0;
  else if (/\bdouble\b/.test(text)) quantity = line.quantity * 2;
  else if (/\b(more|another|extra)\b/.test(text)) quantity = line.quantity + (n ?? 1);
  else if (n !== null) quantity = n;
  const updated = yield* exec(ctx, "update_cart_item", { dish_id: line.dish_id, quantity });
  if (!updated.ok) return yield* say(updated.error?.message ?? "I could not change the cart.");
  if ((updated.data.cart as Json).is_empty) return yield* say(`Removed ${line.name}. Your cart is empty now.`);
  yield* preview(ctx, quantity === 0 ? `Removed ${line.name}.` : `Updated: ${quantity} × ${line.name}.`);
}

async function* swap(ctx: BrainContext, line: CartView["items"][number], milder: boolean, hotter: boolean, text: string): AsyncGenerator<GenieEvent> {
  if (milder && line.spice_level === 0) return yield* say(`${line.name} is already as mild as it gets (spice 0/5).`);
  const wanted = (text.match(/\b(?:for|with|to)\s+(.+)$/)?.[1] ?? "").replace(/\b(something|anything|a|an|some|less|more|spicy|spicier|milder|mild|instead|please|one|dish|that is|thats)\b/g, " ").trim();
  const args: Json = { restaurant_id: ctx.cart.restaurant!.restaurant_id, only_safe: true };
  if (milder) args.max_spice_level = Math.max(0, line.spice_level - 1);
  if (hotter) args.min_spice_level = Math.min(5, line.spice_level + 1);
  if (wanted) args.query = wanted;
  const menu = yield* exec(ctx, "get_menu", args);
  if (!menu.ok) return yield* say(menu.error?.message ?? "I could not read that menu.");
  const family = new Set(words(line.name).filter((w) => w.length > 3));
  const cap = ctx.state.maxTotal;
  const candidates = (menu.data.dishes as Json[])
    .filter((x) => x.safe_for_you && x.dish_id !== line.dish_id)
    // Prefer what fits the stated cap, then the same kind of dish, then rating. The preview still flags anything over budget.
    .map((x) => ({ x, fits: cap === null || Number(x.price) * line.quantity <= cap ? 1 : 0, related: words(String(x.name)).some((w) => family.has(w)) ? 1 : 0 }))
    .sort((a, b) => b.fits - a.fits || b.related - a.related || Number(b.x.rating) - Number(a.x.rating) || Number(a.x.price) - Number(b.x.price));
  const choice = candidates[0]?.x;
  if (!choice) return yield* say(`${ctx.cart.restaurant!.name} has nothing ${milder ? "milder" : hotter ? "spicier" : "matching"} that fits your profile, so I left ${line.name} in your cart.`);
  const removed = yield* exec(ctx, "update_cart_item", { dish_id: line.dish_id, quantity: 0 });
  if (!removed.ok) return yield* say(removed.error?.message ?? "I could not change the cart.");
  yield* addAndPreview(ctx, { dish_id: String(choice.dish_id), name: String(choice.name) }, line.quantity, `Swapped ${line.name} (spice ${line.spice_level}/5) for **${choice.name}** (spice ${choice.spice_level}/5, ${rupees(choice.price)}).`);
}

/* ───────────── everything else ───────────── */

async function* usual(ctx: BrainContext): AsyncGenerator<GenieEvent> {
  const listed = yield* exec(ctx, "list_orders", { limit: 5 });
  const favourite = listed.ok ? (listed.data.usual as Json | null) : null;
  if (!favourite) return yield* say("You have not ordered with me yet, so there is no usual to repeat. Tell me what you feel like and I will remember it for next time.");
  yield* addAndPreview(ctx, { dish_id: String(favourite.dish_id), name: String(favourite.dish_name) }, 1, `Your usual: **${favourite.dish_name}** from ${favourite.restaurant_name} (ordered ${favourite.times_ordered} time${favourite.times_ordered === 1 ? "" : "s"}).`);
}

async function* track(ctx: BrainContext): AsyncGenerator<GenieEvent> {
  const id = ctx.message.match(/ORD-[A-Z0-9]{6,10}/i)?.[0];
  const tracked = yield* exec(ctx, "track_order", id ? { order_id: id } : {});
  if (!tracked.ok) return yield* say(tracked.error?.code === "NOT_FOUND" ? "You have no orders yet." : (tracked.error?.message ?? "I could not look that up."));
  const o = tracked.data;
  const eta = o.status === "DELIVERED" || o.status === "CANCELLED" ? "" : ` About ${o.minutes_remaining} min to go.`;
  yield* say(`Order **${o.order_id}** from ${(o.restaurant as Json).name} is ${statusWords(o.status)}.${eta}${o.can_cancel ? " You can still cancel it." : ""}`);
}

async function* cancel(ctx: BrainContext): AsyncGenerator<GenieEvent> {
  const id = ctx.message.match(/ORD-[A-Z0-9]{6,10}/i)?.[0] ?? ctx.state.lastOrderId;
  let orderId = id;
  if (!orderId) {
    const latest = yield* exec(ctx, "track_order");
    if (!latest.ok) return yield* say("You have no order to cancel.");
    orderId = String(latest.data.order_id);
  }
  const cancelled = yield* exec(ctx, "cancel_order", { order_id: orderId });
  yield* say(cancelled.ok ? `Order **${cancelled.data.order_id}** is cancelled. Nothing will be delivered.` : (cancelled.error?.message ?? "I could not cancel that order."));
}

async function* showCart(ctx: BrainContext): AsyncGenerator<GenieEvent> {
  const viewed = yield* exec(ctx, "view_cart");
  const cart = viewed.data.cart as CartView | undefined;
  if (!cart || cart.is_empty) return yield* say("Your cart is empty.");
  yield* say(`Your cart from **${cart.restaurant?.name}**:\n${cart.items.map((l) => `• ${l.quantity} × ${l.name} — ${rupees(l.line_total)}`).join("\n")}\n**Total ${rupees(cart.total)}**${cart.eta_minutes ? ` · about ${cart.eta_minutes} min` : ""}\n\nSay 'preview' when you are ready to order.`);
}

async function* history(ctx: BrainContext): AsyncGenerator<GenieEvent> {
  const listed = yield* exec(ctx, "list_orders", { limit: 5 });
  const orders = listed.ok ? (listed.data.orders as Json[]) : [];
  if (orders.length === 0) return yield* say("You have no orders yet.");
  yield* say(`Your recent orders:\n${orders.map((o) => `• ${o.order_id} — ${(o.items as Json[]).map((i) => `${i.quantity} × ${i.name}`).join(", ")} — ${rupees(o.total)} — ${statusWords(o.status)}`).join("\n")}`);
}
