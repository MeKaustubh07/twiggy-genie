"use client";

import { ArrowUp, Languages, MessageSquarePlus, Mic, Volume2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, bus, chatStream, type CartView, type GenieEvent, type OrderView, type UiMessage } from "./api";
import { Receipt, Rich, Thinking, Trace } from "./chat/Message";
import { Logo } from "./ui";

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
          const utterance = new SpeechSynthesisUtterance(spoken.replace(/\*\*/g, "").replace(/•/g, ""));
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
    <section className="card flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="scroll-thin flex-1 space-y-5 overflow-y-auto px-4 py-6 sm:px-6">
        {messages.length === 0 && (
          <div className="mx-auto flex max-w-lg flex-col items-center pt-8 text-center sm:pt-14">
            <Logo size={52} />
            <h2 className="display mt-6 text-4xl sm:text-[2.75rem]">
              What are you <em>hungry for?</em>
            </h2>
            <p className="mt-3 text-mute">Say it the way you would to a friend, in English or Hinglish. Every dish is checked against your diet and allergies, and nothing is ordered until you say yes.</p>
            <div className="mt-7 flex flex-wrap justify-center gap-2">
              {[...starters, "My usual", "Kuch teekha khila do under 250"].map((s) => (
                <button key={s} type="button" onClick={() => void send(s)} className="chip">
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) =>
          m.role === "note" ? (
            <div key={i} className="rise mx-auto flex w-fit max-w-full items-center gap-2 rounded-full border border-line bg-raised px-3 py-1 text-xs text-mute">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-ok" />
              {m.content}
            </div>
          ) : m.role === "user" ? (
            <div key={i} className="rise ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-raised px-4 py-2.5 ring-1 ring-line">
              {m.content}
            </div>
          ) : (
            <div key={i} className="rise flex max-w-[94%] gap-3">
              <div className="mt-0.5 hidden shrink-0 sm:block">
                <Logo size={24} />
              </div>
              <div className="min-w-0 flex-1">
                <Trace trace={m.trace ?? []} live={Boolean(m.streaming)} />
                <div className="leading-relaxed">{m.content ? <Rich text={m.content} /> : <Thinking />}</div>
                {m.preview && (
                  <Receipt
                    title={m.preview.restaurant.name}
                    lines={m.preview.items.map((line) => ({ key: line.dish_id, label: `${line.quantity} × ${line.name}`, amount: line.line_total }))}
                    total={m.preview.total}
                    footnote={`About ${m.preview.eta_minutes} min · ${m.preview.delivery_address}`}
                    warning={m.preview.requires_second_confirmation ? `Needs a second confirmation. ${m.preview.second_confirmation_reasons.join(" ")}` : undefined}
                  />
                )}
                {m.stats && !m.streaming && (
                  <div className="mt-2 font-mono text-[11px] text-dim">
                    {m.stats.brain} · {m.stats.latency_ms} ms{m.stats.cost_usd > 0 ? ` · $${m.stats.cost_usd.toFixed(5)}` : ""}
                  </div>
                )}
              </div>
            </div>
          ),
        )}
        <div ref={end} />
      </div>

      {quick.length > 0 && (
        <div className="flex flex-wrap gap-2 px-4 pb-3 sm:px-6">
          {quick.map((q, i) => (
            <button key={q} type="button" onClick={() => void send(q)} className={i === 0 && /^yes/i.test(q) ? "btn btn-accent rounded-full" : "chip"}>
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
        className="mx-3 flex items-center gap-1.5 rounded-2xl border border-line bg-raised p-1.5 transition-colors focus-within:border-line-strong sm:mx-5"
      >
        <button type="button" onClick={toggleMic} title="Speak your order" aria-label="Speak your order" aria-pressed={listening} className={`btn btn-icon shrink-0 ${listening ? "pulse bg-danger/15 text-danger" : "btn-quiet"}`}>
          <Mic size={17} />
        </button>
        <input value={input} onChange={(e) => setInput(e.target.value)} maxLength={1000} aria-label="Message Genie" placeholder={listening ? "Listening…" : "Spicy veg dosa under ₹300, in 30 minutes"} className="h-10 min-w-0 flex-1 bg-transparent px-1 outline-none placeholder:text-dim" />
        <button type="submit" disabled={busy || !input.trim()} aria-label="Send" title="Send" className="btn btn-icon btn-accent shrink-0">
          <ArrowUp size={17} strokeWidth={2.5} />
        </button>
      </form>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2.5 text-xs text-dim sm:px-7">
        <label className="flex cursor-pointer items-center gap-1.5 transition-colors hover:text-mute">
          <input type="checkbox" checked={speak} onChange={(e) => setSpeak(e.target.checked)} className="accent-accent" />
          <Volume2 size={13} /> Read replies aloud
        </label>
        <button type="button" onClick={() => setVoiceLang(voiceLang === "en-IN" ? "hi-IN" : "en-IN")} className="inline-flex items-center gap-1.5 transition-colors hover:text-mute">
          <Languages size={13} /> Voice: {voiceLang === "en-IN" ? "English (India)" : "Hindi"}
        </button>
        <button type="button" onClick={() => void load(true)} className="ml-auto inline-flex items-center gap-1.5 transition-colors hover:text-mute">
          <MessageSquarePlus size={13} /> New chat
        </button>
      </div>
    </section>
  );
}
