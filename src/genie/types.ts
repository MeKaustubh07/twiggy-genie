import type { CartView } from "@/commerce/cart";
import type { OrderView, PreviewView } from "@/commerce/orders";

/** A preview the user has been shown and not yet answered. Lives in server-side session state, never in the model's context. */
export interface PendingConfirmation {
  confirmationId: string;
  total: number;
  summary: string;
  expiresAt: string;
  /** The turn in which the preview was shown. */
  previewTurn: number;
  /** "second": place_order answered RECONFIRMATION_REQUIRED and Genie is waiting for the second yes. */
  stage: "first" | "second";
  reasons: string[];
}

export interface ShownDish {
  dish_id: string;
  name: string;
  price: number;
  spice_level: number;
  restaurant_id: string;
  restaurant_name: string;
}

/** The small state machine that code owns. The model can read a summary of it but cannot write it. */
export interface GenieState {
  turn: number;
  pending: PendingConfirmation | null;
  /** True once Genie has asked its one clarifying question for the current order. */
  clarified: boolean;
  /** Spending cap the user stated in chat for the current order. */
  maxTotal: number | null;
  /** How many the user asked for, remembered while they choose between options ("10 paneer biryanis" → picks an alternative). */
  wantedQuantity: number | null;
  /** Dishes Genie last put in front of the user, so "the second one" can be resolved. */
  shown: ShownDish[];
  /** A dish waiting for the user's agreement to replace a cart from another restaurant. */
  offer: { dish_id: string; quantity: number; name: string } | null;
  /**
   * The one question Genie's last message put to the user: confirm this preview, replace the cart,
   * or choose from a list. A yes or no can only answer this question, and only in the very next turn.
   */
  asked: { kind: "confirm" | "offer" | "choice"; turn: number } | null;
  lastOrderId: string | null;
  lang: "en" | "hinglish";
}

export const emptyState = (): GenieState => ({ turn: 0, pending: null, clarified: false, maxTotal: null, wantedQuantity: null, shown: [], offer: null, asked: null, lastOrderId: null, lang: "en" });

export interface TraceEntry {
  id: string;
  name: string;
  args: Record<string, unknown>;
  ok?: boolean;
  code?: string;
  summary?: string;
  ms?: number;
}

export interface TurnStats {
  brain: string;
  tool_calls: number;
  latency_ms: number;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  /** How the turn was routed by the gate: confirm_yes, confirm_no, clarify or plan. */
  route: string;
}

export type PreviewCard = Omit<PreviewView, "confirmation_id" | "next_step">;

/** Everything the chat stream can carry. The UI renders these as they arrive. */
export type GenieEvent =
  | { type: "session"; session_id: string }
  | { type: "text"; delta: string }
  | { type: "tool_call"; id: string; name: string; args: Record<string, unknown> }
  | { type: "tool_result"; id: string; name: string; ok: boolean; code?: string; summary: string; ms: number }
  | { type: "cart"; cart: CartView }
  | { type: "preview"; preview: PreviewCard; second: boolean }
  | { type: "order"; order: OrderView }
  | { type: "guard"; kind: string; message: string }
  | { type: "clarify"; question: string; options: string[] }
  | { type: "suggestions"; options: string[] }
  | { type: "notice"; message: string }
  | { type: "done"; stats: TurnStats }
  | { type: "error"; message: string };
