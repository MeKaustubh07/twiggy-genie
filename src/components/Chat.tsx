"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, bus, chatStream, rupees, type CartView, type GenieEvent, type OrderView, type TraceEntry, type UiMessage } from "./api";

interface SessionInfo {
  session_id: string | null;
  messages: UiMessage[];
  suggestions: string[];
  planner: string;
}

interface Props {
  onCart: (cart: CartView) => void;
  onOrder: (order: OrderView) => void;
  onGuard: () => void;
  onPlanner: (planner: string) => void;
}

/** Renders **bold** and line breaks. Everything else is shown as plain text, so nothing in a reply can inject markup. */
function Rich({ text }: { text: string }) {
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

function Trace({ trace, live }: { trace: TraceEntry[]; live: boolean }) {
  const [open, setOpen] = useState(live);
  useEffect(() => setOpen(live), [live]);
  if (trace.length === 0) return null;
  const blocked = trace.filter((t) => t.ok === false).length;
  return (
    <div className="mb-2 rounded-xl border border-line bg-paper/70 text-xs">
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-mute hover:text-ink">
        <span className="font-mono">{open ? "▾" : "▸"}</span>
        <span>
          {trace.length} tool call{trace.length === 1 ? "" : "s"} over MCP{blocked ? ` · ${blocked} refused by the server` : ""}
        </span>
      </button>
      {open && (
        <ol className="border-t border-line px-3 py-2 space-y-1.5">
          {trace.map((t) => (
            <li key={t.id} className="rise">
              <div className="flex items-baseline gap-2">
                <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${t.ok === undefined ? "bg-saffron blink" : t.ok ? "bg-leaf" : "bg-chilli"}`} />
                <code className="font-mono font-semibold text-ink">{t.name}</code>
                <code className="truncate font-mono text-mute">{JSON.stringify(t.args)}</code>
                {t.ms !== undefined && <span className="ml-auto shrink-0 text-mute">{t.ms} ms</span>}
              </div>
              {t.summary && <div className={`pl-4 ${t.ok === false ? "text-chilli" : "text-mute"}`}>→ {t.summary}</div>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

type Recognition = { lang: string; interimResults: boolean; onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onend: () => void; onerror: () => void; start: () => void; stop: () => void };

export function Chat({ onCart, onOrder, onGuard, onPlanner }: Props) {
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [starters, setStarters] = useState<string[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [speak, setSpeak] = useState(false);
  const [voiceLang, setVoiceLang] = useState<"en-IN" | "hi-IN">("en-IN");
  const session = useRef<string | null>(null);
  const busyRef = useRef(false);
  const end = useRef<HTMLDivElement>(null);
  const recognition = useRef<Recognition | null>(null);

  const load = useCallback(
    async (fresh = false) => {
      const info = await api<SessionInfo>(`/api/genie/session${fresh ? "?new=1" : ""}`);
      session.current = info.session_id;
      setMessages(info.messages);
      setStarters(info.suggestions);
      onPlanner(info.planner);
    },
    [onPlanner],
  );
  useEffect(() => {
    load().catch(() => undefined);
  }, [load]);
  useEffect(() => {
    // Block body on purpose: newer browsers return a Promise from scrollIntoView, which an effect must not return.
    end.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  const send = useCallback(
    async (raw: string) => {
      const message = raw.trim();
      if (!message || busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      setInput("");
      setMessages((list) => [...list, { role: "user", content: message }, { role: "assistant", content: "", trace: [], streaming: true }]);
      const patch = (change: (m: UiMessage) => UiMessage) => setMessages((list) => list.map((m, i) => (i === list.length - 1 ? change(m) : m)));
      let spoken = "";
      try {
        await chatStream({ message, session_id: session.current }, (event: GenieEvent) => {
          switch (event.type) {
            case "session":
              session.current = event.session_id;
              break;
            case "text":
              spoken += event.delta;
              patch((m) => ({ ...m, content: m.content + event.delta }));
              break;
            case "tool_call":
              patch((m) => ({ ...m, trace: [...(m.trace ?? []), { id: event.id, name: event.name, args: event.args }] }));
              break;
            case "tool_result":
              patch((m) => ({ ...m, trace: (m.trace ?? []).map((t) => (t.id === event.id ? { ...t, ok: event.ok, code: event.code, summary: event.summary, ms: event.ms } : t)) }));
              break;
            case "cart":
              onCart(event.cart);
              break;
            case "preview":
              patch((m) => ({ ...m, preview: event.preview }));
              break;
            case "order":
              onOrder(event.order);
              break;
            case "guard":
              onGuard();
              break;
            case "clarify":
            case "suggestions":
              patch((m) => ({ ...m, options: event.options }));
              break;
            case "notice":
            case "error":
              patch((m) => ({ ...m, content: `${m.content}${m.content ? "\n\n" : ""}${event.message}` }));
              break;
            case "done":
              patch((m) => ({ ...m, stats: event.stats, streaming: false }));
              break;
          }
        });
      } catch (error) {
        patch((m) => ({ ...m, content: error instanceof Error ? error.message : "Genie is unavailable.", streaming: false }));
      } finally {
        patch((m) => ({ ...m, streaming: false }));
        busyRef.current = false;
        setBusy(false);
        if (speak && spoken && "speechSynthesis" in window) {
          const utterance = new SpeechSynthesisUtterance(spoken.replace(/\*\*/g, "").replace(/[•⚠️]/g, ""));
          utterance.lang = voiceLang;
          window.speechSynthesis.cancel();
          window.speechSynthesis.speak(utterance);
        }
      }
    },
    [onCart, onGuard, onOrder, speak, voiceLang],
  );

  useEffect(() => bus.on("twiggy:say", (text) => void send(text)), [send]);
  useEffect(() => bus.on("twiggy:note", (text) => setMessages((list) => [...list, { role: "note", content: text }])), []);

  const toggleMic = () => {
    if (listening) return recognition.current?.stop();
    const Ctor = (window as unknown as Record<string, new () => Recognition>).SpeechRecognition ?? (window as unknown as Record<string, new () => Recognition>).webkitSpeechRecognition;
    if (!Ctor) return bus.note("Voice input is not supported in this browser. Chrome, Edge and Safari support it.");
    const r = new Ctor();
    r.lang = voiceLang;
    r.interimResults = false;
    r.onresult = (e) => void send(e.results[0][0].transcript);
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    recognition.current = r;
    setListening(true);
    r.start();
  };

  const last = messages[messages.length - 1];
  const quick = !busy && last?.role === "assistant" ? (last.options ?? []) : [];

  return (
    <section className="flex min-h-0 flex-1 flex-col rounded-3xl border border-line bg-card shadow-sm">
      <div className="scroll-thin flex-1 space-y-4 overflow-y-auto px-4 py-5 sm:px-6">
        {messages.length === 0 && (
          <div className="mx-auto max-w-md pt-8 text-center">
            <div className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-saffron-soft text-3xl">🧞</div>
            <h2 className="text-xl font-semibold">What are you hungry for?</h2>
            <p className="mt-1 text-sm text-mute">Say it the way you would to a friend, in English or Hinglish. I check every dish against your diet and allergies, and I never order until you say yes.</p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {[...starters, "My usual", "Kuch teekha khila do under 250"].map((s) => (
                <button key={s} type="button" onClick={() => void send(s)} className="rounded-full border border-line bg-paper px-3 py-1.5 text-sm hover:border-saffron hover:text-saffron">
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) =>
          m.role === "note" ? (
            <div key={i} className="rise mx-auto w-fit max-w-full rounded-full bg-leaf-soft px-3 py-1 text-center text-xs text-leaf">{m.content}</div>
          ) : m.role === "user" ? (
            <div key={i} className="rise ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-ink px-4 py-2 text-sm text-paper">{m.content}</div>
          ) : (
            <div key={i} className="rise max-w-[92%]">
              <Trace trace={m.trace ?? []} live={Boolean(m.streaming)} />
              <div className="w-fit max-w-full rounded-2xl rounded-bl-md bg-paper px-4 py-2.5 text-sm leading-relaxed">
                {m.content ? <Rich text={m.content} /> : <span className="blink text-mute">Genie is thinking…</span>}
              </div>
              {m.preview && (
                <div className="mt-2 w-full max-w-sm rounded-2xl border border-saffron/40 bg-saffron-soft p-3 text-sm">
                  <div className="flex items-center justify-between font-semibold">
                    <span>{m.preview.restaurant.name}</span>
                    <span>{rupees(m.preview.total)}</span>
                  </div>
                  <ul className="mt-1 text-mute">
                    {m.preview.items.map((l) => (
                      <li key={l.dish_id} className="flex justify-between gap-3">
                        <span>
                          {l.quantity} × {l.name}
                        </span>
                        <span>{rupees(l.line_total)}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-1 text-xs text-mute">
                    ~{m.preview.eta_minutes} min · {m.preview.delivery_address}
                  </div>
                  {m.preview.requires_second_confirmation && <div className="mt-1 text-xs font-medium text-chilli">Needs a second confirmation: {m.preview.second_confirmation_reasons.join(" ")}</div>}
                </div>
              )}
              {m.stats && !m.streaming && (
                <div className="mt-1 pl-1 text-[11px] text-mute">
                  {m.stats.brain} · {m.stats.latency_ms} ms{m.stats.cost_usd > 0 ? ` · $${m.stats.cost_usd.toFixed(5)}` : ""}
                </div>
              )}
            </div>
          ),
        )}
        <div ref={end} />
      </div>

      {quick.length > 0 && (
        <div className="flex flex-wrap gap-2 border-t border-line px-4 py-2 sm:px-6">
          {quick.map((q, i) => (
            <button key={q} type="button" onClick={() => void send(q)} className={`rounded-full px-3 py-1.5 text-sm ${i === 0 && /^yes/i.test(q) ? "bg-saffron font-semibold text-white hover:opacity-90" : "border border-line bg-paper hover:border-saffron"}`}>
              {q}
            </button>
          ))}
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
        className="flex items-center gap-2 border-t border-line p-3"
      >
        <button type="button" onClick={toggleMic} title="Speak your order" aria-label="Speak your order" className={`grid h-10 w-10 shrink-0 place-items-center rounded-full border ${listening ? "blink border-chilli bg-chilli-soft" : "border-line bg-paper hover:border-saffron"}`}>
          🎙️
        </button>
        <input value={input} onChange={(e) => setInput(e.target.value)} maxLength={1000} placeholder={listening ? "Listening…" : "e.g. spicy veg dosa under ₹300 in 30 minutes"} className="h-10 min-w-0 flex-1 rounded-full border border-line bg-paper px-4 text-sm outline-none focus:border-saffron" />
        <button type="submit" disabled={busy || !input.trim()} className="h-10 shrink-0 rounded-full bg-saffron px-5 text-sm font-semibold text-white disabled:opacity-40">
          Send
        </button>
      </form>
      <div className="flex flex-wrap items-center gap-3 px-4 pb-3 text-[11px] text-mute">
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={speak} onChange={(e) => setSpeak(e.target.checked)} /> Read replies aloud
        </label>
        <button type="button" onClick={() => setVoiceLang(voiceLang === "en-IN" ? "hi-IN" : "en-IN")} className="underline">
          Voice: {voiceLang === "en-IN" ? "English (India)" : "Hindi"}
        </button>
        <button type="button" onClick={() => void load(true)} className="ml-auto underline">
          New chat
        </button>
      </div>
    </section>
  );
}
