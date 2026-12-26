"use client";

import { Check, Copy, Flame, Moon, Sun } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

const never = () => () => undefined;
/** This site's own address. Empty while the page is rendered on the server, where there is no window. */
export const useOrigin = () => useSyncExternalStore(never, () => window.location.origin, () => "");

/** The Twiggy mark: a twig, two leaves and a spark. Drawn in code so the brand needs no image file. */
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <span className="logo" style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 32 32" width={size} height={size} fill="currentColor">
        <path d="M10 25C11 18 14 13 21 9" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        <path d="M15 16.6c2.6-3 5.6-3.6 8.8-1.4-2.4 3.2-5.4 3.7-8.8 1.4z" />
        <path d="M12.4 20c-3.6-.9-5.4-3.2-5-7 3.5 1.1 5.3 3.4 5 7z" />
        <path d="M24.5 19.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" />
      </svg>
    </span>
  );
}

/** Flips the theme by changing one attribute on <html>; the palette in globals.css does the rest. */
export function ThemeToggle() {
  const flip = () => {
    const root = document.documentElement;
    const next = root.dataset.theme === "light" ? "dark" : "light";
    root.dataset.theme = next;
    try {
      localStorage.setItem("twiggy-theme", next);
    } catch {
      /* storage is blocked: the choice lasts for this page only */
    }
  };
  return (
    <button type="button" onClick={flip} className="btn btn-quiet btn-icon" aria-label="Switch between dark and light" title="Switch between dark and light">
      <Sun size={16} className="theme-sun" />
      <Moon size={16} className="theme-moon" />
    </button>
  );
}

/** The square-and-dot mark Indian menus use: green for vegetarian, amber for egg, red for meat. */
export function VegMark({ type }: { type: string }) {
  const tone = type === "veg" ? "text-ok" : type === "egg" ? "text-warn" : "text-danger";
  const label = type === "veg" ? "Vegetarian" : type === "egg" ? "Contains egg" : "Non-vegetarian";
  return (
    <span role="img" aria-label={label} title={label} className={`grid h-3.5 w-3.5 shrink-0 place-items-center rounded-[3px] border-[1.5px] border-current ${tone}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
    </span>
  );
}

export function Spice({ level }: { level: number }) {
  if (!level) return null;
  return (
    <span role="img" aria-label={`Spice ${level} of 5`} title={`Spice ${level} of 5`} className="inline-flex shrink-0 items-center gap-0.5 text-accent">
      <Flame size={11} />
      <span className="text-[10px] tabular-nums">{level}</span>
    </span>
  );
}

/** Eases its children in the first time they scroll into view. The attribute is set on the node directly, so nothing re-renders. */
export function Reveal({ children, delay = 0, className = "" }: { children: ReactNode; delay?: number; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        node.dataset.in = "true";
        observer.disconnect();
      },
      { rootMargin: "0px 0px -8% 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} className={`reveal ${className}`} style={{ transitionDelay: `${delay}ms` }}>
      {children}
    </div>
  );
}

/** A modal shell: closes on Escape or a click on the dimmed area outside the panel. */
export function Dialog({ label, onClose, wide = false, children }: { label: string; onClose: () => void; wide?: boolean; children: ReactNode }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 grid place-items-center overflow-y-auto bg-black/60 p-3 backdrop-blur-sm" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={label} className={`rise card scroll-thin max-h-[92dvh] w-full overflow-y-auto p-5 shadow-2xl sm:p-6 ${wide ? "max-w-2xl" : "max-w-md"}`}>
        {children}
      </div>
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: Array<{ value: T; label: string }>; onChange: (value: T) => void }) {
  return (
    <div role="tablist" className="scroll-thin inline-flex max-w-full overflow-x-auto rounded-xl border border-line bg-raised p-1">
      {options.map((option) => (
        <button key={option.value} type="button" role="tab" aria-selected={value === option.value} onClick={() => onChange(option.value)} className={`shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${value === option.value ? "bg-surface text-fg shadow-sm ring-1 ring-line" : "text-mute hover:text-fg"}`}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function CodeBlock({ title, code }: { title: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-bg text-left">
      <div className="flex items-center justify-between gap-3 border-b border-line px-3 py-2 text-xs text-mute">
        <span className="truncate">{title}</span>
        <button type="button" onClick={() => void copy()} className="inline-flex shrink-0 items-center gap-1 transition-colors hover:text-fg">
          {copied ? <Check size={13} /> : <Copy size={13} />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="scroll-thin overflow-x-auto p-3 font-mono text-[12px] leading-relaxed text-fg">{code}</pre>
    </div>
  );
}
