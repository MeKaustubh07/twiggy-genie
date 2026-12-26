"use client";

import { ChevronRight, Receipt as ReceiptIcon, Terminal, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { rupees, type TraceEntry } from "../api";

/** Renders **bold** and line breaks. Everything else is shown as plain text, so nothing in a reply can inject markup. */
export function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split("\n").map((line, i) => (
        <span key={i} className="block min-h-[0.6em]">
          {line.split(/(\*\*[^*]+\*\*)/g).map((part, j) => (part.startsWith("**") && part.endsWith("**") ? <strong key={j}>{part.slice(2, -2)}</strong> : <span key={j}>{part}</span>))}
        </span>
      ))}
    </>
  );
}

/** The tool calls behind a reply: name, arguments, outcome and time. Open while the turn is running, collapsed afterwards. */
export function Trace({ trace, live }: { trace: TraceEntry[]; live: boolean }) {
  const [open, setOpen] = useState(live);
  useEffect(() => setOpen(live), [live]);
  if (trace.length === 0) return null;
  const refused = trace.filter((t) => t.ok === false).length;
  return (
    <div className="mb-2.5 overflow-hidden rounded-xl border border-line bg-bg/60 text-xs">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-2 px-3 py-2 text-left text-mute transition-colors hover:text-fg">
        <Terminal size={13} className="shrink-0" />
        <span>
          {trace.length} tool call{trace.length === 1 ? "" : "s"} over MCP
        </span>
        {refused > 0 && <span className="tag tag-danger">{refused} refused by the server</span>}
        <ChevronRight size={14} className={`ml-auto shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
      </button>
      {open && (
        <ol className="space-y-2 border-t border-line px-3 py-2.5 font-mono">
          {trace.map((t) => (
            <li key={t.id} className="rise">
              <div className="flex items-center gap-2">
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${t.ok === undefined ? "pulse bg-accent" : t.ok ? "bg-ok" : "bg-danger"}`} />
                <span className="font-semibold text-fg">{t.name}</span>
                <span className="truncate text-dim">{JSON.stringify(t.args)}</span>
                {t.ms !== undefined && <span className="ml-auto shrink-0 tabular-nums text-dim">{t.ms} ms</span>}
              </div>
              {t.summary && <div className={`pl-3.5 font-sans ${t.ok === false ? "text-danger" : "text-mute"}`}>{t.summary}</div>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export interface ReceiptProps {
  title: string;
  lines: Array<{ key: string; label: string; amount: number }>;
  total: number;
  footnote: string;
  /** Shown when the order needs a second yes: above the high-value threshold or over the user's budget. */
  warning?: string;
}

/** The order preview: what will be placed, for how much, and where it goes. Nothing is placed until the user says yes. */
export function Receipt({ title, lines, total, footnote, warning }: ReceiptProps) {
  return (
    <div className="mt-3 w-full max-w-sm overflow-hidden rounded-2xl border border-line bg-surface text-sm">
      <div className="flex items-center gap-2 border-b border-dashed border-line px-4 py-2.5">
        <ReceiptIcon size={14} className="shrink-0 text-accent" />
        <span className="truncate font-semibold">{title}</span>
        <span className="ml-auto shrink-0 text-xs text-dim">Order preview</span>
      </div>
      <ul className="space-y-1 px-4 py-3 text-mute">
        {lines.map((line) => (
          <li key={line.key} className="flex justify-between gap-3">
            <span>{line.label}</span>
            <span className="tabular-nums">{rupees(line.amount)}</span>
          </li>
        ))}
      </ul>
      <div className="flex items-center justify-between border-t border-line px-4 py-2.5 font-semibold">
        <span>Total</span>
        <span className="tabular-nums">{rupees(total)}</span>
      </div>
      <div className="px-4 pb-3 text-xs text-dim">{footnote}</div>
      {warning && (
        <div className="flex gap-2 border-t border-line bg-warn/10 px-4 py-2.5 text-xs text-warn">
          <TriangleAlert size={14} className="mt-px shrink-0" />
          <span>{warning}</span>
        </div>
      )}
    </div>
  );
}

export const Thinking = () => (
  <span className="dots" role="status" aria-label="Genie is thinking">
    <span />
    <span />
    <span />
  </span>
);
