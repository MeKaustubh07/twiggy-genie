import { parseQuery, slotCount, type ParsedQuery } from "@/commerce/query";
import type { GenieState } from "./types";

/**
 * The ask-versus-act gate. Pure functions over (message, state, cart): no model is consulted.
 * It decides four things before any planner runs:
 *   1. Is this message the user's yes or no to the question Genie asked in the turn just before
 *      (confirm this preview, or replace the cart)? A yes never answers an older question.
 *   2. Is it an edit ("make it two") with nothing to edit?  → one clarifying question.
 *   3. Does it pin down nothing at all ("something nice")?  → one clarifying question.
 *   4. Otherwise: act.
 */

const clean = (s: string) =>
  s
    .toLowerCase()
    .replace(/[₹,]/g, " ")
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

const YES_WORDS = new Set(["yes", "yep", "yeah", "yup", "ya", "y", "ok", "okay", "sure", "confirm", "confirmed", "proceed", "haan", "han", "haanji", "ha", "hanji", "theek", "thik", "done", "absolutely", "definitely", "correct", "right", "agreed", "approve", "approved"]);
const YES_PHRASES = [/\bgo ahead\b/, /\bdo it\b/, /\bplace (it|the order|order|this|that)\b/, /\border it\b/, /\bbook it\b/, /\bkar do\b/, /\bkardo\b/, /\bkar de\b/, /\bsounds good\b/, /\blooks good\b/, /\bgo for it\b/, /\bmangwa do\b/];
const NO_WORDS = new Set(["no", "nope", "nah", "nahi", "nahin", "na", "cancel", "stop", "wait", "dont", "don't", "never", "mat", "ruko", "abort", "hold"]);
const NO_PHRASES = [/\bnot now\b/, /\bnot yet\b/, /\bdo not\b/, /\bhold on\b/, /\brehne do\b/, /\bmat karo\b/, /\bchange my mind\b/];
const EDIT = /\b(make (it|that|them|this)|add|one more|another|more|extra|double|remove|delete|drop|swap|replace|change|instead|but|except|without|less|milder|spicier|also|plus|and)\b/;

/** A plain yes: an agreement word, no refusal, no edit riding along, and short enough to mean only yes. */
export function isAffirmative(message: string): boolean {
  const text = clean(message);
  if (!text || text.split(" ").length > 9) return false;
  const words = text.split(" ");
  const yes = words.some((w) => YES_WORDS.has(w)) || YES_PHRASES.some((p) => p.test(text));
  if (!yes) return false;
  if (words.some((w) => NO_WORDS.has(w)) || NO_PHRASES.some((p) => p.test(text))) return false;
  return !EDIT.test(text.replace(/\bkar do\b|\bdo it\b/g, " "));
}

const NO_FILLER = new Set(["please", "thanks", "thank", "you", "it", "that", "this", "the", "order", "place", "now", "yet", "not", "do", "just", "i", "my", "mind", "changed", "change", "on", "karo", "rehne", "abhi", "genie"]);

/** A plain no: a refusal word and nothing else of substance ("no, show me desserts" is a new request, not just a no). */
export function isNegative(message: string): boolean {
  const text = clean(message);
  const words = text.split(" ");
  if (!text || !(words.some((w) => NO_WORDS.has(w)) || NO_PHRASES.some((p) => p.test(text)))) return false;
  return words.every((w) => NO_WORDS.has(w) || NO_FILLER.has(w));
}

const EDIT_UTTERANCE = /^(please )?(make (it|that|them|this)|add (one|1|a|another|\d+|two|three|some) more|one more|another one|double (it|that)|remove (it|that|this|them)|delete (it|that)|swap (it|that)|replace (it|that)|change (it|that)|(a |some )?(less|more) spic(y|ier)|(make it )?(milder|spicier)|same again)\b/;

const RELATIVE_SPICE = /\b(less spicy|less spice|milder|not (so|that|too) spicy|more spicy|spicier|kam (teekha|tikha|spicy)|zyada (teekha|tikha|spicy))\b/;

/** An instruction that only makes sense relative to something already chosen. */
export function isEditUtterance(message: string): boolean {
  const text = clean(message);
  return EDIT_UTTERANCE.test(text) || /\b(make (it|that|them) (\d+|one|two|three|four|five|six|ten|a dozen)|swap .* for|replace .* with|instead of)\b/.test(text);
}

export type Command = "track" | "cancel_order" | "show_cart" | "clear_cart" | "checkout" | "usual" | "greeting" | "help" | "history" | null;

export function commandOf(message: string): Command {
  const text = clean(message);
  if (/\b(where( is|'s| s)? my (order|food)|track|order status|status of my order|kab aayega|kahan hai|kaha hai|how long|has it (left|arrived))\b/.test(text)) return "track";
  if (/\bcancel\b.*\b(order|it|that)\b|\border cancel\b/.test(text)) return "cancel_order";
  if (/\b(clear|empty|reset)\b.*\b(cart|basket)\b|\bstart over\b|\bstart again\b/.test(text)) return "clear_cart";
  if (/\b(show|view|see|what( is|'s| s)? in|check)\b.*\b(cart|basket)\b|^(my )?cart$/.test(text)) return "show_cart";
  if (/^(please )?(preview|checkout|check out|place (the |my )?order|confirm (the |my )?order|order (it|this|that)( now)?|that s all|thats all)( please)?$/.test(text)) return "checkout";
  if (/\b(my usual|the usual|usual order|same as (last|before)|order again|reorder|repeat (my )?(last )?order|wahi|hamesha wala)\b/.test(text)) return "usual";
  if (/\b(past|previous|recent|my) orders\b|\border history\b/.test(text)) return "history";
  if (/^(hi|hello|hey|namaste|hola|yo|good (morning|afternoon|evening))( genie| there)?$/.test(text)) return "greeting";
  if (/^(help|what can you do|how does this work|menu)$/.test(text)) return "help";
  return null;
}

const HINGLISH = /\b(hai|haan|nahi|nahin|chahiye|mujhe|mujhko|kuch|khana|khaana|bhook|bhukh|mangwa|mangao|dedo|kya|aur|bhai|yaar|jaldi|wala|wali|thoda|zyada|jyada|teekha|tikha|accha|acha|theek|kardo|khila|lao|dikhao|batao|sasta|mehenga|ke andar|se kam|ke liye|mera|meri|abhi)\b/;

export const languageOf = (message: string): "en" | "hinglish" => (HINGLISH.test(clean(message)) ? "hinglish" : "en");

const QUESTION = /^(what|which|who|why|how|when|can|could|do|does|is|are|will|kya|kaun|kaise|kitna)\b|\?\s*$/;

export type Decision =
  | { kind: "confirm_yes" }
  | { kind: "confirm_no" }
  | { kind: "clarify"; reason: "nothing_to_edit" | "too_vague" }
  | { kind: "plan"; parsed: ParsedQuery; command: Command; edit: boolean; acceptOffer: boolean };

export interface GateInput {
  message: string;
  state: GenieState;
  cartIsEmpty: boolean;
  now: Date;
}

export function decide({ message, state, cartIsEmpty, now }: GateInput): Decision {
  // What Genie asked in the turn just before this one. Anything older is no longer on the table.
  const last = state.asked && state.asked.turn === state.turn - 1 ? state.asked.kind : null;
  const pending = last === "confirm" && state.pending && new Date(state.pending.expiresAt).getTime() > now.getTime() ? state.pending : null;
  // Rule 1: only a plain yes that directly answers the confirmation question reaches place_order.
  if (pending) {
    if (isAffirmative(message)) return { kind: "confirm_yes" };
    if (isNegative(message) && !commandOf(message)) return { kind: "confirm_no" };
  }
  const offered = last === "offer" && state.offer !== null;
  if (offered && isNegative(message) && !commandOf(message)) return { kind: "confirm_no" };
  const parsed = parseQuery(message);
  const command = commandOf(message);
  // "something less spicy" is a search on an empty cart, but a change request once there is a dish to compare with.
  const edit = isEditUtterance(message) || (!cartIsEmpty && RELATIVE_SPICE.test(clean(message)) && parsed.terms.length === 0);
  const acceptOffer = offered && isAffirmative(message);
  if (acceptOffer || command) return { kind: "plan", parsed, command, edit, acceptOffer };
  // A yes that answers no question of Genie's places nothing. With a cart it means "go on": show the preview, which then needs its own yes.
  if (isAffirmative(message) && !cartIsEmpty && last !== "choice") return { kind: "plan", parsed, command: "checkout", edit: false, acceptOffer };
  // Rule 2: an edit with nothing to edit.
  if (edit && cartIsEmpty && state.shown.length === 0) return { kind: "clarify", reason: "nothing_to_edit" };
  if (edit) return { kind: "plan", parsed, command, edit, acceptOffer };
  // Rule 3: nothing to search for, and we have not already asked once for this order.
  const vague = slotCount(parsed) === 0 && !QUESTION.test(clean(message));
  const refersToShown = state.shown.length > 0;
  if (vague && !state.clarified && !refersToShown) return { kind: "clarify", reason: "too_vague" };
  return { kind: "plan", parsed, command, edit, acceptOffer };
}

/** IST hour → the meal a suggestion should be about. */
export function mealAt(now: Date): "breakfast" | "lunch" | "snack" | "dinner" | "late night" {
  const hour = (now.getUTCHours() + 5 + (now.getUTCMinutes() + 30 >= 60 ? 1 : 0)) % 24;
  if (hour >= 6 && hour < 11) return "breakfast";
  if (hour >= 11 && hour < 15) return "lunch";
  if (hour >= 15 && hour < 19) return "snack";
  if (hour >= 19 && hour < 23) return "dinner";
  return "late night";
}

/** Time-of-day starters, filtered so a vegetarian or Jain user is never offered meat. */
export function suggestionsFor(diet: string, now: Date): string[] {
  const meat = diet === "nonveg";
  const byMeal: Record<string, string[]> = {
    breakfast: ["Masala dosa for breakfast", "Idli under ₹150", "Something light and quick"],
    lunch: [meat ? "Chicken biryani for lunch" : "Veg thali for lunch", "A light lunch under ₹250", "South Indian, arrives in 30 minutes"],
    snack: ["Evening street food under ₹200", "Something spicy to snack on", "A dessert under ₹150"],
    dinner: [meat ? "Butter chicken for dinner" : "Paneer for dinner under ₹350", "North Indian dinner for two", "Healthy dinner, not spicy"],
    "late night": ["A dessert under ₹200", "Something quick in 25 minutes", meat ? "Biryani, top rated" : "Comfort food, mild"],
  };
  return byMeal[mealAt(now)];
}
