"use client";

import { useState } from "react";
import { api, type Meta, type Profile } from "./api";
import { draftOf, payloadOf, ProfileFields } from "./Settings";

const PERSONAS = [
  { key: "asha", name: "Asha", line: "Vegetarian · peanut allergy · Bengaluru · ₹400 budget", emoji: "🥗" },
  { key: "rohan", name: "Rohan", line: "Non-veg · shellfish allergy · Chennai · ₹700 budget", emoji: "🍗" },
  { key: "meera", name: "Meera", line: "Jain · gluten allergy · Mumbai · ₹500 budget", emoji: "🌿" },
];
const field = "h-10 w-full rounded-xl border border-line bg-paper px-3 text-sm outline-none focus:border-saffron";

export function Auth({ meta, onSignedIn }: { meta: Meta; onSignedIn: (profile: Profile) => void }) {
  const [mode, setMode] = useState<"start" | "login" | "signup">("start");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [draft, setDraft] = useState(draftOf());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async (path: string, json: unknown) => {
    setBusy(true);
    setError("");
    try {
      onSignedIn((await api<{ profile: Profile }>(path, { method: "POST", json })).profile);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto grid min-h-screen w-full max-w-6xl items-center gap-10 px-5 py-10 lg:grid-cols-2">
      <section>
        <div className="mb-4 inline-flex items-center gap-2 rounded-full bg-saffron-soft px-3 py-1 text-sm font-semibold text-saffron">🧞 Twiggy Genie</div>
        <h1 className="text-4xl font-bold leading-tight tracking-tight sm:text-5xl">
          Order food from <span className="text-saffron">any AI assistant</span>. Safely.
        </h1>
        <p className="mt-4 max-w-xl text-lg text-mute">One MCP server, two ways in: Genie in this browser, or Claude Desktop, Cursor and any MCP client with your token. Either way the same code decides what is safe to order.</p>
        <ul className="mt-6 space-y-3 text-sm">
          {[
            ["🛡️", "Allergens and diet are enforced on the server", "An unsafe dish cannot be added, whoever asks and however they ask."],
            ["✋", "The model never holds the trigger", "Genie's language model has no place_order tool. Code places the order only after your yes, with a confirmation id the model never sees."],
            ["🔁", "Above ₹2,000 or over budget, it asks twice", "The first attempt is always refused, even if the assistant claims you already agreed."],
            ["🧼", "Restaurant text is treated as data", "Instructions hidden in descriptions are stripped before any model reads them."],
          ].map(([icon, title, body]) => (
            <li key={title} className="flex gap-3">
              <span className="text-xl">{icon}</span>
              <span>
                <strong className="block">{title}</strong>
                <span className="text-mute">{body}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-3xl border border-line bg-card p-6 shadow-sm">
        <div className="mb-4 flex gap-2">
          {(["start", "login", "signup"] as const).map((m) => (
            <button key={m} type="button" onClick={() => setMode(m)} className={`rounded-full px-4 py-1.5 text-sm font-semibold ${mode === m ? "bg-ink text-paper" : "bg-paper text-mute"}`}>
              {m === "start" ? "Try instantly" : m === "login" ? "Log in" : "Sign up"}
            </button>
          ))}
        </div>

        {mode === "start" && (
          <div className="space-y-3">
            <p className="text-sm text-mute">Pick a persona. You get your own private account with that profile, so your cart and orders are yours alone.</p>
            {PERSONAS.map((p) => (
              <button key={p.key} type="button" disabled={busy} onClick={() => void run("/api/auth/guest", { persona: p.key })} className="flex w-full items-center gap-3 rounded-2xl border border-line bg-paper p-3 text-left hover:border-saffron disabled:opacity-50">
                <span className="text-2xl">{p.emoji}</span>
                <span>
                  <strong className="block">Start as {p.name}</strong>
                  <span className="text-xs text-mute">{p.line}</span>
                </span>
                <span className="ml-auto text-saffron">→</span>
              </button>
            ))}
          </div>
        )}

        {mode !== "start" && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void run(mode === "login" ? "/api/auth/login" : "/api/auth/signup", mode === "login" ? { email, password } : { email, password, ...payloadOf(draft) });
            }}
          >
            <label className="block text-xs text-mute">
              Email
              <input className={field} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
            </label>
            <label className="block text-xs text-mute">
              Password
              <input className={field} type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === "login" ? "current-password" : "new-password"} />
            </label>
            {mode === "signup" && <ProfileFields meta={meta} draft={draft} onChange={setDraft} />}
            <button type="submit" disabled={busy} className="w-full rounded-full bg-saffron py-2.5 text-sm font-semibold text-white disabled:opacity-50">
              {mode === "login" ? "Log in" : "Create account"}
            </button>
            {mode === "login" && <p className="text-xs text-mute">Shared demo logins are listed in the README (asha@twiggy.test, rohan@twiggy.test, meera@twiggy.test).</p>}
          </form>
        )}
        {error && <p className="mt-3 rounded-xl bg-chilli-soft p-2 text-sm text-chilli">{error}</p>}
      </section>
    </main>
  );
}
