"use client";

import { ArrowUp, Bike, Mic, ShoppingBag } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { TraceEntry } from "../api";
import { Receipt, Trace } from "../chat/Message";
import { Logo, VegMark } from "../ui";

/**
 * A scripted replay of one order, drawn with the same components the product uses.
 * The dish, restaurant, price and ETA are what the live API returns for this profile.
 */
const TRACE: TraceEntry[] = [
  { id: "1", name: "search_restaurants", args: { query: "masala dosa", max_price: 300 }, ok: true, summary: "Open restaurants with a dish that is safe for you", ms: 41 },
  { id: "2", name: "add_to_cart", args: { dish_id: "D2118", quantity: 1 }, ok: true, summary: "Masala Dosa (Large) added · cart ₹272", ms: 23 },
  { id: "3", name: "preview_order", args: {}, ok: true, summary: "Total ₹272 · the confirmation id stays with the code, not the model", ms: 19 },
];
const LAST = 7;
const STEPS = ["Placed", "Accepted", "Preparing", "Out for delivery", "Delivered"];

const UserBubble = ({ children }: { children: ReactNode }) => <div className="rise ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-raised px-4 py-2.5 ring-1 ring-line">{children}</div>;

const MiniPanel = ({ icon, title, badge, children }: { icon: ReactNode; title: string; badge?: string; children: ReactNode }) => (
  <div className="card p-4">
    <div className="mb-3 flex items-center gap-2">
      <span className="text-dim">{icon}</span>
      <span className="eyebrow">{title}</span>
      {badge && <span className="tag ml-auto font-mono">{badge}</span>}
    </div>
    {children}
  </div>
);

export function HeroDemo() {
  const [step, setStep] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    // With reduced motion the replay does not loop: it shows the finished order.
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const advance = (next: number) => {
      setStep(next);
      if (!still) timer = setTimeout(() => advance(next >= LAST ? 0 : next + 1), next >= LAST ? 5200 : next === 0 ? 600 : 1050);
    };
    timer = setTimeout(() => advance(still ? LAST : 1), 400);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div inert aria-hidden="true" className="card overflow-hidden text-left select-none" style={{ boxShadow: "0 50px 140px -50px var(--glow), 0 30px 60px -40px rgba(0,0,0,0.6)" }}>
      <div className="flex items-center gap-3 border-b border-line bg-raised/60 px-4 py-2.5">
        <span className="flex gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-line-strong" />
          <span className="h-2.5 w-2.5 rounded-full bg-line-strong" />
          <span className="h-2.5 w-2.5 rounded-full bg-line-strong" />
        </span>
        <span className="mx-auto flex items-center gap-1.5 truncate pr-10 text-xs text-dim">
          <span className="font-medium text-mute">Asha</span>
          <span className="tag">Vegetarian</span>
          <span className="tag tag-danger">no peanut</span>
          <span className="tag hidden sm:inline-flex">₹400 budget</span>
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex h-[35rem] min-w-0 flex-col">
          <div className="flex flex-1 flex-col gap-4 overflow-hidden p-4 sm:p-6">
            {step >= 1 && <UserBubble>Masala dosa under ₹300</UserBubble>}
            {step >= 2 && (
              <div className="rise flex gap-3">
                <div className="mt-0.5 hidden shrink-0 sm:block">
                  <Logo size={24} />
                </div>
                <div className="min-w-0 flex-1">
                  <Trace trace={TRACE.slice(0, Math.min(step - 1, TRACE.length))} live={step < 5} />
                  {step >= 5 && (
                    <div className="rise">
                      <p className="leading-relaxed">
                        Found it: <strong>Masala Dosa (Large)</strong> from Sweet Corner 85, inside your budget. Shall I place it?
                      </p>
                      <Receipt title="Sweet Corner 85" lines={[{ key: "dosa", label: "1 × Masala Dosa (Large)", amount: 272 }]} total={272} footnote="About 31 min · Indiranagar, Bengaluru" />
                    </div>
                  )}
                </div>
              </div>
            )}
            {step === 5 && (
              <div className="rise flex flex-wrap gap-2 sm:pl-9">
                <span className="btn btn-accent rounded-full">Yes, place it</span>
                <span className="chip">No, change something</span>
              </div>
            )}
            {step >= 6 && <UserBubble>Yes, place it</UserBubble>}
            {step >= 7 && (
              <div className="rise flex gap-3">
                <div className="mt-0.5 hidden shrink-0 sm:block">
                  <Logo size={24} />
                </div>
                <p className="leading-relaxed">
                  Done. Order <strong>ORD-7K2M9QXA</strong> is placed, and it should reach you in about 31 minutes.
                </p>
              </div>
            )}
          </div>
          <div className="mx-3 mb-3 flex items-center gap-1.5 rounded-2xl border border-line bg-raised p-1.5 sm:mx-5 sm:mb-5">
            <span className="btn btn-icon text-mute">
              <Mic size={17} />
            </span>
            <span className="flex-1 truncate px-1 text-dim">Spicy veg dosa under ₹300, in 30 minutes</span>
            <span className="btn btn-icon btn-accent opacity-45">
              <ArrowUp size={17} strokeWidth={2.5} />
            </span>
          </div>
        </div>

        <div className="hidden flex-col gap-3 border-l border-line bg-bg/40 p-4 lg:flex">
          <MiniPanel icon={<ShoppingBag size={14} />} title="Live cart" badge={step >= 3 ? "1 item" : undefined}>
            {step < 3 ? (
              <p className="text-sm text-mute">Empty. It fills in as the tools run.</p>
            ) : (
              <div className="rise">
                <div className="mb-2.5 text-sm font-semibold">Sweet Corner 85</div>
                <div className="flex items-center gap-2.5 text-sm">
                  <VegMark type="veg" />
                  <span className="min-w-0 flex-1 truncate">Masala Dosa (Large)</span>
                  <span className="tabular-nums">₹272</span>
                </div>
                <div className="mt-3 flex justify-between border-t border-line pt-2.5 text-sm font-semibold">
                  <span>Total</span>
                  <span className="tabular-nums">₹272</span>
                </div>
                <div className="mt-3 h-1 overflow-hidden rounded-full bg-raised">
                  <div className="h-full w-[68%] rounded-full bg-ok" />
                </div>
                <div className="mt-1.5 text-xs text-dim">₹128 left of your ₹400 budget</div>
              </div>
            )}
          </MiniPanel>
          <MiniPanel icon={<Bike size={14} />} title="Live order" badge={step >= 7 ? "ORD-7K2M9QXA" : undefined}>
            {step < 7 ? (
              <p className="text-sm text-mute">Nothing is placed until you say yes.</p>
            ) : (
              <ol className="rise">
                {STEPS.map((label, i) => (
                  <li key={label} className="relative flex items-center gap-3 pb-3 text-sm last:pb-0">
                    {i < STEPS.length - 1 && <span className="absolute top-[19px] bottom-0 left-[9px] w-px bg-line" />}
                    <span className={`relative grid h-[19px] w-[19px] shrink-0 place-items-center rounded-full ${i === 0 ? "live bg-accent text-accent-ink" : "border border-line-strong bg-surface"}`}>{i === 0 && <span className="h-1.5 w-1.5 rounded-full bg-current" />}</span>
                    <span className={i === 0 ? "font-medium" : "text-dim"}>{label}</span>
                  </li>
                ))}
              </ol>
            )}
          </MiniPanel>
        </div>
      </div>
    </div>
  );
}
