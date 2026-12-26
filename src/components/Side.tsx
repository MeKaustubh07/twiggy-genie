"use client";

import { Bike, Check, Clock, Minus, Plus, ShieldAlert, ShieldCheck, ShoppingBag, TriangleAlert } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { api, bus, rupees, STATUS_LABEL, type CartView, type OrderView } from "./api";
import { Spice, VegMark } from "./ui";

const Panel = ({ icon, title, badge, children }: { icon: ReactNode; title: string; badge?: string; children: ReactNode }) => (
  <section className="card p-4">
    <header className="mb-3 flex items-center gap-2">
      <span className="text-dim">{icon}</span>
      <h3 className="eyebrow">{title}</h3>
      {badge && <span className="tag ml-auto font-mono">{badge}</span>}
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
    <Panel icon={<ShoppingBag size={14} />} title="Live cart" badge={cart && !cart.is_empty ? `${cart.item_count} item${cart.item_count === 1 ? "" : "s"}` : undefined}>
      {!cart || cart.is_empty ? (
        <p className="text-sm text-mute">Empty. Ask Genie for something and it appears here as the tools run.</p>
      ) : (
        <>
          <div className="mb-2.5 text-sm font-semibold">{cart.restaurant?.name}</div>
          <ul className="space-y-2.5">
            {cart.items.map((line) => (
              <li key={line.dish_id} className="rise flex items-center gap-2.5 text-sm">
                <VegMark type={line.veg_type} />
                <span className="min-w-0 flex-1 truncate">{line.name}</span>
                <Spice level={line.spice_level} />
                <span className="flex shrink-0 items-center rounded-lg border border-line">
                  <button type="button" aria-label={`One fewer ${line.name}`} onClick={() => void change(line.dish_id, line.quantity - 1)} className="grid h-6 w-6 place-items-center text-mute transition-colors hover:text-fg">
                    <Minus size={12} />
                  </button>
                  <span className="w-5 text-center text-xs tabular-nums">{line.quantity}</span>
                  <button type="button" aria-label={`One more ${line.name}`} onClick={() => void change(line.dish_id, line.quantity + 1)} className="grid h-6 w-6 place-items-center text-mute transition-colors hover:text-fg">
                    <Plus size={12} />
                  </button>
                </span>
                <span className="w-14 shrink-0 text-right tabular-nums">{rupees(line.line_total)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex items-center justify-between border-t border-line pt-2.5 text-sm font-semibold">
            <span>Total</span>
            <span className="tabular-nums">{rupees(cart.total)}</span>
          </div>
          {cart.eta_minutes ? (
            <div className="mt-1.5 flex items-center gap-1.5 text-xs text-dim">
              <Clock size={12} className="shrink-0" />
              About {cart.eta_minutes} min ({cart.prep_minutes} prep + {cart.travel_minutes} travel)
            </div>
          ) : null}
          {limit !== null && (
            <div className="mt-3">
              <div className="h-1 overflow-hidden rounded-full bg-raised">
                <div className={`h-full rounded-full transition-[width] duration-500 ${cart.budget.over_budget ? "bg-danger" : "bg-ok"}`} style={{ width: `${Math.min(100, (cart.total / limit) * 100)}%` }} />
              </div>
              <div className={`mt-1.5 text-xs ${cart.budget.over_budget ? "text-danger" : "text-dim"}`}>{cart.budget.over_budget ? `Over your ${rupees(limit)} budget: Genie will ask twice` : `${rupees(cart.budget.remaining)} left of your ${rupees(limit)} budget`}</div>
            </div>
          )}
          {cart.issues.map((issue) => (
            <p key={issue} className="mt-2 flex gap-2 rounded-lg bg-danger/10 px-2.5 py-1.5 text-xs text-danger">
              <TriangleAlert size={13} className="mt-px shrink-0" />
              {issue}
            </p>
          ))}
          <button type="button" onClick={() => bus.say("checkout")} className="btn btn-solid mt-3.5 w-full">
            Preview order
          </button>
          <p className="mt-2 text-center text-[11px] text-dim">Nothing is placed until you say yes in the chat.</p>
        </>
      )}
      {error && <p className="mt-2 text-xs text-danger">{error}</p>}
    </Panel>
  );
}

const STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
const NOTE: Record<string, string> = {
  ACCEPTED: "The restaurant accepted your order",
  PREPARING: "Your food is being prepared",
  OUT_FOR_DELIVERY: "Your order is out for delivery",
  DELIVERED: "Delivered. Enjoy your meal!",
  CANCELLED: "Order cancelled",
};
const clock = (at: string, seconds = false) => new Date(at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}) });

/** Subscribes to the order's SSE stream and pushes every status change into the chat as it happens. */
export function OrderTracker({ order, onOrder }: { order: OrderView | null; onOrder: (order: OrderView) => void }) {
  const id = order?.order_id;
  const finished = order?.status === "DELIVERED" || order?.status === "CANCELLED";
  useEffect(() => {
    if (!id || finished) return;
    const source = new EventSource(`/api/orders/${id}/stream`);
    let seen = "";
    // The newest copy of the order; progress ticks only carry the minutes, so they are merged into it.
    let current = order as OrderView;
    source.addEventListener("status", (event) => {
      const next = JSON.parse((event as MessageEvent<string>).data) as OrderView;
      current = next;
      onOrder(next);
      if (seen && seen !== next.status && NOTE[next.status]) bus.note(`${NOTE[next.status]} · ${next.order_id}${next.minutes_remaining > 0 ? ` · about ${next.minutes_remaining} min to go` : ""}`);
      seen = next.status;
      if (next.status === "DELIVERED" || next.status === "CANCELLED") source.close();
    });
    source.addEventListener("progress", (event) => {
      const p = JSON.parse((event as MessageEvent<string>).data) as { minutes_remaining: number };
      current = { ...current, minutes_remaining: p.minutes_remaining };
      onOrder(current);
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
    <Panel icon={<Bike size={14} />} title="Live order" badge={order.order_id}>
      <div className="text-sm font-semibold">{order.restaurant.name}</div>
      <div className="mt-0.5 text-xs text-mute">
        {order.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")} · {rupees(order.total)}
      </div>
      {order.status === "CANCELLED" ? (
        <p className="mt-3 rounded-lg bg-danger/10 px-2.5 py-1.5 text-sm text-danger">Cancelled</p>
      ) : (
        <ol className="mt-4">
          {STEPS.map((step, i) => {
            const done = i < reached || (i === reached && finished);
            const current = i === reached && !finished;
            return (
              <li key={step} className="relative flex items-center gap-3 pb-3 text-sm last:pb-0">
                {i < STEPS.length - 1 && <span className={`absolute top-[19px] bottom-0 left-[9px] w-px ${i < reached ? "bg-ok" : "bg-line"}`} />}
                <span className={`relative grid h-[19px] w-[19px] shrink-0 place-items-center rounded-full ${done ? "bg-ok text-bg" : current ? "live bg-accent text-accent-ink" : "border border-line-strong bg-surface"}`}>
                  {done && <Check size={12} strokeWidth={3} />}
                  {current && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
                </span>
                <span className={i <= reached ? "font-medium" : "text-dim"}>{STATUS_LABEL[step]}</span>
                <span className="ml-auto font-mono text-[11px] text-dim">{clock(order.timeline[i]?.at ?? order.placed_at, true)}</span>
              </li>
            );
          })}
        </ol>
      )}
      {!finished && (
        <p className="mt-3 text-xs text-dim">
          About {order.minutes_remaining} min to go · simulated at {order.simulation.speed}× speed
        </p>
      )}
      {order.can_cancel && (
        <button type="button" onClick={() => void cancel()} className="mt-2 text-xs text-danger underline-offset-2 hover:underline">
          Cancel order
        </button>
      )}
    </Panel>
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
    <Panel icon={<ShieldCheck size={14} />} title="Safety ledger" badge={events.length ? `${events.length} blocked` : undefined}>
      {events.length === 0 ? (
        <p className="text-sm text-mute">Every refusal made by code (allergens, diet, closed restaurants, unconfirmed or large orders) is logged here.</p>
      ) : (
        <ul className="space-y-2.5">
          {events.slice(0, 5).map((e, i) => (
            <li key={`${e.at}-${i}`} className="flex items-start gap-2 text-xs">
              <ShieldAlert size={14} className="mt-px shrink-0 text-danger" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-fg">{GUARD_LABEL[e.kind] ?? e.kind}</span>
                <span className="block truncate text-dim">{String(e.detail.dish ?? e.detail.restaurant_id ?? e.detail.code ?? (e.detail.total ? rupees(Number(e.detail.total)) : "in chat"))}</span>
              </span>
              <span className="shrink-0 font-mono text-[11px] text-dim">{clock(e.at)}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
