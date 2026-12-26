"use client";

import { useCallback, useEffect, useState } from "react";
import { api, type CartView, type Meta, type OrderView, type Profile } from "./api";
import { Auth } from "./Auth";
import { Chat } from "./Chat";
import { Settings } from "./Settings";
import { CartPanel, OrderTracker, SafetyLedger } from "./Side";

export function App() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [cart, setCart] = useState<CartView | null>(null);
  const [order, setOrder] = useState<OrderView | null>(null);
  const [guardTick, setGuardTick] = useState(0);
  const [planner, setPlanner] = useState("");
  const [settings, setSettings] = useState(false);

  useEffect(() => {
    api<Meta>("/api/meta").then(setMeta).catch(() => undefined);
    api<{ profile: Profile }>("/api/me").then((r) => setProfile(r.profile)).catch(() => setProfile(null));
  }, []);
  useEffect(() => {
    if (!profile) return;
    api<{ cart: CartView }>("/api/cart").then((r) => setCart(r.cart)).catch(() => undefined);
    api<{ orders: OrderView[] }>("/api/orders?limit=1").then((r) => setOrder(r.orders[0] ?? null)).catch(() => undefined);
    // Re-run only when a different user signs in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.name, profile === null]);

  const onGuard = useCallback(() => setGuardTick((n) => n + 1), []);
  const onOrder = useCallback((next: OrderView) => setOrder(next), []);
  const onCart = useCallback((next: CartView) => setCart(next), []);
  const logout = async () => {
    await api("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    setProfile(null);
    setCart(null);
    setOrder(null);
  };

  if (profile === undefined || !meta) return <div className="grid min-h-screen place-items-center text-mute">Loading Twiggy…</div>;
  if (profile === null) return <Auth meta={meta} onSignedIn={setProfile} />;

  return (
    <div className="mx-auto flex h-dvh w-full max-w-7xl flex-col gap-3 p-3 sm:p-4">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div className="flex items-center gap-2 text-lg font-bold">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-saffron text-xl">🧞</span>
          Twiggy Genie
        </div>
        {planner && (
          <span className="rounded-full bg-paper px-2.5 py-1 text-xs text-mute ring-1 ring-line" title="Which planner chooses tool calls. place_order is never available to it.">
            planner: {planner}
          </span>
        )}
        <div className="ml-auto flex items-center gap-2 text-sm">
          <button type="button" onClick={() => setSettings(true)} className="rounded-full bg-card px-3 py-1.5 ring-1 ring-line hover:ring-saffron" title="Edit profile or connect an MCP client">
            <strong>{profile.name}</strong>
            <span className="text-mute">
              {" "}
              · {profile.diet}
              {profile.allergens.length ? ` · no ${profile.allergens.map((a) => a.replace("_", " ")).join(", ")}` : ""} · {profile.area ?? profile.city ?? "no address"}
              {profile.budget ? ` · ₹${profile.budget}` : ""}
            </span>
          </button>
          <button type="button" onClick={() => setSettings(true)} className="rounded-full bg-ink px-3 py-1.5 font-semibold text-paper">
            Connect MCP
          </button>
          <button type="button" onClick={() => void logout()} className="text-mute underline">
            Log out
          </button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
        <Chat key={profile.name} onCart={onCart} onOrder={onOrder} onGuard={onGuard} onPlanner={setPlanner} />
        <aside className="scroll-thin flex w-full shrink-0 flex-col gap-3 overflow-y-auto lg:w-[360px]">
          <CartPanel cart={cart} onCart={onCart} />
          <OrderTracker order={order} onOrder={onOrder} />
          <SafetyLedger refresh={guardTick} />
        </aside>
      </div>
      {settings && <Settings meta={meta} profile={profile} onSaved={setProfile} onClose={() => setSettings(false)} />}
    </div>
  );
}
