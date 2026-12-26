"use client";

import { LogOut, Plug } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, rupees, type CartView, type Meta, type OrderView, type Profile } from "./api";
import { Chat } from "./Chat";
import { Landing } from "./Landing";
import { Settings, type SettingsTab } from "./Settings";
import { CartPanel, OrderTracker, SafetyLedger } from "./Side";
import { Logo, ThemeToggle } from "./ui";

const DIET_LABEL: Record<string, string> = { veg: "Vegetarian", jain: "Jain", eggetarian: "Eggetarian", nonveg: "Non-veg" };

export function App() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [cart, setCart] = useState<CartView | null>(null);
  const [order, setOrder] = useState<OrderView | null>(null);
  const [guardTick, setGuardTick] = useState(0);
  const [planner, setPlanner] = useState("");
  const [settings, setSettings] = useState<SettingsTab | null>(null);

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

  // Unknown yet: one request decides between the landing page and the workspace.
  if (profile === undefined) {
    return (
      <div className="grid min-h-dvh place-items-center" role="status" aria-label="Loading Twiggy Genie">
        <div className="pulse">
          <Logo size={44} />
        </div>
      </div>
    );
  }
  if (profile === null) return <Landing meta={meta} onSignedIn={setProfile} />;

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[88rem] flex-col gap-3 p-3 sm:p-4 lg:h-dvh">
      <header className="flex items-center gap-2.5">
        <Logo size={30} />
        <span className="shrink-0 font-semibold tracking-tight whitespace-nowrap">Twiggy Genie</span>
        {planner && (
          <span className="tag ml-1 hidden font-mono md:inline-flex" title="Which planner chooses tool calls. place_order is never available to it.">
            <span className="h-1.5 w-1.5 rounded-full bg-ok" />
            {planner}
          </span>
        )}
        <div className="ml-auto flex min-w-0 items-center gap-1.5">
          <button type="button" onClick={() => setSettings("profile")} className="btn btn-outline min-w-0 gap-2 pl-1.5" title="Edit your profile and safety rules">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent/15 text-xs font-semibold text-accent">{profile.name.slice(0, 1).toUpperCase()}</span>
            <span className="truncate">{profile.name}</span>
            <span className="hidden items-center gap-1 xl:flex">
              <span className="tag">{DIET_LABEL[profile.diet] ?? profile.diet}</span>
              {profile.allergens.map((a) => (
                <span key={a} className="tag tag-danger">
                  no {a.replace("_", " ")}
                </span>
              ))}
              <span className="tag">{profile.area ?? profile.city ?? "no address"}</span>
              {profile.budget ? <span className="tag">{rupees(profile.budget)}</span> : null}
            </span>
          </button>
          <button type="button" onClick={() => setSettings("mcp")} className="btn btn-solid shrink-0" title="Use the same tools from Claude Desktop, Cursor or any MCP client">
            <Plug size={15} />
            <span className="hidden sm:inline">Connect MCP</span>
          </button>
          <ThemeToggle />
          <button type="button" onClick={() => void logout()} className="btn btn-quiet btn-icon shrink-0" aria-label="Log out" title="Log out">
            <LogOut size={16} />
          </button>
        </div>
      </header>
      <div className="flex flex-1 flex-col gap-3 lg:min-h-0 lg:flex-row">
        <div className="flex h-[78dvh] min-h-0 flex-col lg:h-auto lg:flex-1">
          <Chat key={profile.name} onCart={onCart} onOrder={onOrder} onGuard={onGuard} onPlanner={setPlanner} />
        </div>
        <aside className="scroll-thin flex w-full shrink-0 flex-col gap-3 lg:w-[360px] lg:overflow-y-auto">
          <CartPanel cart={cart} onCart={onCart} />
          <OrderTracker order={order} onOrder={onOrder} />
          <SafetyLedger refresh={guardTick} />
        </aside>
      </div>
      {settings && meta && <Settings meta={meta} profile={profile} tab={settings} onTab={setSettings} onSaved={setProfile} onClose={() => setSettings(null)} />}
    </div>
  );
}
