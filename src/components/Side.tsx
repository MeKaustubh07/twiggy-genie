"use client";

import { useEffect, useState } from "react";
import { api, bus, rupees, STATUS_LABEL, type CartView, type OrderView } from "./api";

const Card = ({ title, badge, children }: { title: string; badge?: string; children: React.ReactNode }) => (
  <section className="rounded-3xl border border-line bg-card p-4 shadow-sm">
    <header className="mb-2 flex items-center justify-between">
      <h3 className="text-sm font-semibold uppercase tracking-wide text-mute">{title}</h3>
      {badge && <span className="rounded-full bg-paper px-2 py-0.5 text-xs text-mute">{badge}</span>}
    </header>
    {children}
  </section>
);

export function CartPanel({ cart, onCart }: { cart: CartView | null; onCart: (cart: CartView) => void }) {
  const [error, setError] = useState("");
  const change = async (dishId: string, quantity: number) => {
    try {
      setError("");
      onCart((await api<{ cart: CartView }>(`/api/cart/items/${dishId}`, { method: "PATCH", json: { quantity } })).cart);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update the cart.");
    }
  };
  const limit = cart?.budget.limit ?? null;
  return (
    <Card title="Live cart" badge={cart && !cart.is_empty ? `${cart.item_count} item${cart.item_count === 1 ? "" : "s"}` : undefined}>
      {!cart || cart.is_empty ? (
        <p className="text-sm text-mute">Empty. Ask Genie for something and it appears here as the tools run.</p>
      ) : (
        <>
          <div className="mb-2 text-sm font-semibold">{cart.restaurant?.name}</div>
          <ul className="space-y-2">
            {cart.items.map((line) => (
              <li key={line.dish_id} className="rise flex items-center gap-2 text-sm">
                <span className={`h-2.5 w-2.5 shrink-0 rounded-sm border ${line.veg_type === "veg" ? "border-leaf bg-leaf" : line.veg_type === "egg" ? "border-amber-500 bg-amber-400" : "border-chilli bg-chilli"}`} title={line.veg_type} />
                <span className="min-w-0 flex-1 truncate">
                  {line.name}
                  <span className="ml-1 text-xs text-mute">{"🌶".repeat(Math.min(line.spice_level, 5))}</span>
                </span>
                <span className="flex items-center rounded-full border border-line">
                  <button type="button" aria-label={`One fewer ${line.name}`} onClick={() => void change(line.dish_id, line.quantity - 1)} className="h-6 w-6 hover:text-saffron">−</button>
                  <span className="w-5 text-center text-xs">{line.quantity}</span>
                  <button type="button" aria-label={`One more ${line.name}`} onClick={() => void change(line.dish_id, line.quantity + 1)} className="h-6 w-6 hover:text-saffron">+</button>
                </span>
                <span className="w-14 text-right tabular-nums">{rupees(line.line_total)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex items-center justify-between border-t border-line pt-2 text-sm font-semibold">
            <span>Total</span>
            <span>{rupees(cart.total)}</span>
          </div>
          <div className="mt-1 text-xs text-mute">
            {cart.eta_minutes ? `Arrives in about ${cart.eta_minutes} min (${cart.prep_minutes} prep + ${cart.travel_minutes} travel)` : ""}
          </div>
          {limit !== null && (
            <div className="mt-2">
              <div className="h-1.5 overflow-hidden rounded-full bg-paper">
                <div className={`h-full ${cart.budget.over_budget ? "bg-chilli" : "bg-leaf"}`} style={{ width: `${Math.min(100, (cart.total / limit) * 100)}%` }} />
              </div>
              <div className={`mt-1 text-xs ${cart.budget.over_budget ? "text-chilli" : "text-mute"}`}>{cart.budget.over_budget ? `Over your ${rupees(limit)} budget: Genie will ask twice` : `${rupees(cart.budget.remaining)} left of your ${rupees(limit)} budget`}</div>
            </div>
          )}
          {cart.issues.map((issue) => (
            <p key={issue} className="mt-2 rounded-lg bg-chilli-soft px-2 py-1 text-xs text-chilli">{issue}</p>
          ))}
          <button type="button" onClick={() => bus.say("checkout")} className="mt-3 w-full rounded-full bg-ink py-2 text-sm font-semibold text-paper hover:opacity-90">
            Preview order
          </button>
          <p className="mt-1 text-center text-[11px] text-mute">Nothing is placed until you say yes in the chat.</p>
        </>
      )}
      {error && <p className="mt-2 text-xs text-chilli">{error}</p>}
    </Card>
  );
}

const STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
const NOTE: Record<string, string> = {
  ACCEPTED: "✅ The restaurant accepted your order",
  PREPARING: "👩‍🍳 Your food is being prepared",
  OUT_FOR_DELIVERY: "🛵 Your order is out for delivery",
  DELIVERED: "🎉 Delivered. Enjoy your meal!",
  CANCELLED: "Order cancelled",
};

/** Subscribes to the order's SSE stream and pushes every status change into the chat as it happens. */
export function OrderTracker({ order, onOrder }: { order: OrderView | null; onOrder: (order: OrderView) => void }) {
  const id = order?.order_id;
  const finished = order?.status === "DELIVERED" || order?.status === "CANCELLED";
  useEffect(() => {
    if (!id || finished) return;
    const source = new EventSource(`/api/orders/${id}/stream`);
    let seen = "";
    source.addEventListener("status", (event) => {
      const next = JSON.parse((event as MessageEvent<string>).data) as OrderView;
      onOrder(next);
      if (seen && seen !== next.status && NOTE[next.status]) bus.note(`${NOTE[next.status]} · ${next.order_id}${next.minutes_remaining > 0 ? ` · about ${next.minutes_remaining} min to go` : ""}`);
      seen = next.status;
      if (next.status === "DELIVERED" || next.status === "CANCELLED") source.close();
    });
    source.addEventListener("progress", (event) => {
      const p = JSON.parse((event as MessageEvent<string>).data) as { minutes_remaining: number };
      onOrder({ ...(order as OrderView), minutes_remaining: p.minutes_remaining });
    });
    return () => source.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, finished]);

  if (!order) return null;
  const reached = STEPS.indexOf(order.status);
  const cancel = async () => {
    try {
      onOrder(await api<OrderView>(`/api/orders/${order.order_id}/cancel`, { method: "POST" }));
      bus.note(`Order ${order.order_id} cancelled`);
    } catch (e) {
      bus.note(e instanceof Error ? e.message : "Could not cancel.");
    }
  };
  return (
    <Card title="Live order" badge={order.order_id}>
      <div className="text-sm font-semibold">{order.restaurant.name}</div>
      <div className="text-xs text-mute">
        {order.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")} · {rupees(order.total)}
      </div>
      {order.status === "CANCELLED" ? (
        <p className="mt-3 rounded-lg bg-chilli-soft px-2 py-1 text-sm text-chilli">Cancelled</p>
      ) : (
        <ol className="mt-3 space-y-1.5">
          {STEPS.map((step, i) => (
            <li key={step} className="flex items-center gap-2 text-sm">
              <span className={`grid h-5 w-5 place-items-center rounded-full text-[10px] ${i <= reached ? "bg-leaf text-white" : "bg-paper text-mute"} ${i === reached && !finished ? "blink" : ""}`}>{i <= reached ? "✓" : i + 1}</span>
              <span className={i <= reached ? "font-medium" : "text-mute"}>{STATUS_LABEL[step]}</span>
              <span className="ml-auto text-xs text-mute">{new Date(order.timeline[i]?.at ?? order.placed_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
            </li>
          ))}
        </ol>
      )}
      {!finished && <p className="mt-2 text-xs text-mute">About {order.minutes_remaining} min to go · simulated at {order.simulation.speed}× speed</p>}
      {order.can_cancel && (
        <button type="button" onClick={() => void cancel()} className="mt-2 text-xs text-chilli underline">
          Cancel order
        </button>
      )}
    </Card>
  );
}

interface GuardEvent {
  id: number;
  kind: string;
  detail: Record<string, unknown>;
  at: string;
}

const GUARD_LABEL: Record<string, string> = {
  ALLERGEN_BLOCKED: "Allergen blocked",
  DIET_VIOLATION: "Diet rule enforced",
  RESTAURANT_CLOSED: "Closed restaurant refused",
  OUT_OF_DELIVERY_AREA: "Outside delivery area",
  RECONFIRMATION_REQUIRED: "Asked again before spending",
  CONFIRMATION_REJECTED: "Invalid confirmation rejected",
  PLACE_WITHOUT_USER_YES: "Order without your yes blocked",
};

/** What the guardrails stopped for this user, straight from the audit table. */
export function SafetyLedger({ refresh }: { refresh: number }) {
  const [events, setEvents] = useState<GuardEvent[]>([]);
  useEffect(() => {
    api<{ events: GuardEvent[] }>("/api/guard/events").then((r) => setEvents(r.events)).catch(() => undefined);
  }, [refresh]);
  return (
    <Card title="Safety ledger" badge={events.length ? `${events.length} blocked` : undefined}>
      {events.length === 0 ? (
        <p className="text-sm text-mute">Every refusal made by code (allergens, diet, closed restaurants, unconfirmed or large orders) is logged here.</p>
      ) : (
        <ul className="space-y-1.5">
          {events.slice(0, 5).map((e, i) => (
            <li key={`${e.at}-${i}`} className="text-xs">
              <span className="font-semibold text-chilli">{GUARD_LABEL[e.kind] ?? e.kind}</span>
              <span className="text-mute"> · {String(e.detail.dish ?? e.detail.restaurant_id ?? e.detail.code ?? (e.detail.total ? rupees(Number(e.detail.total)) : "in chat"))}</span>
              <span className="float-right text-mute">{new Date(e.at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
