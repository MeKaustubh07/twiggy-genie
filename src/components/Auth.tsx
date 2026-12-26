"use client";

import { ArrowRight, X } from "lucide-react";
import { useState } from "react";
import { api, type Meta, type Profile } from "./api";
import { draftOf, payloadOf, ProfileFields } from "./Settings";
import { Dialog, Logo, Segmented } from "./ui";

export type AuthMode = "start" | "login" | "signup";

/** The three demo profiles. Starting as one creates a private account with that profile, so carts and orders are never shared. */
export const PERSONAS = [
  { key: "asha", name: "Asha", tags: ["Vegetarian", "Bengaluru", "₹400 budget"], avoid: "peanut" },
  { key: "rohan", name: "Rohan", tags: ["Non-veg", "Chennai", "₹700 budget"], avoid: "shellfish" },
  { key: "meera", name: "Meera", tags: ["Jain", "Mumbai", "₹500 budget"], avoid: "gluten" },
];

const MODES: Array<{ value: AuthMode; label: string }> = [
  { value: "start", label: "Try instantly" },
  { value: "login", label: "Log in" },
  { value: "signup", label: "Sign up" },
];

interface Props {
  meta: Meta | null;
  mode: AuthMode;
  onMode: (mode: AuthMode) => void;
  onSignedIn: (profile: Profile) => void;
  onClose: () => void;
}

export function AuthDialog({ meta, mode, onMode, onSignedIn, onClose }: Props) {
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
    <Dialog label="Start using Twiggy Genie" onClose={onClose} wide={mode === "signup"}>
      <div className="mb-5 flex items-center gap-3">
        <Logo size={34} />
        <div className="min-w-0">
          <div className="font-semibold">Twiggy Genie</div>
          <div className="text-xs text-dim">Your cart and orders stay private to your account.</div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="btn btn-quiet btn-icon ml-auto shrink-0">
          <X size={16} />
        </button>
      </div>
      <Segmented value={mode} options={MODES} onChange={onMode} />

      {mode === "start" && (
        <div className="mt-5 space-y-2.5">
          <p className="text-sm text-mute">Pick a profile. You get your own account with that diet, allergy and budget, ready to order.</p>
          {PERSONAS.map((p) => (
            <button key={p.key} type="button" disabled={busy} onClick={() => void run("/api/auth/guest", { persona: p.key })} className="group flex w-full items-center gap-3 rounded-2xl border border-line bg-raised p-3 text-left transition-colors hover:border-line-strong disabled:opacity-50">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent/15 font-semibold text-accent">{p.name[0]}</span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">Start as {p.name}</span>
                <span className="mt-1.5 flex flex-wrap gap-1">
                  {p.tags.map((tag) => (
                    <span key={tag} className="tag">
                      {tag}
                    </span>
                  ))}
                  <span className="tag tag-danger">no {p.avoid}</span>
                </span>
              </span>
              <ArrowRight size={16} className="shrink-0 text-dim transition-all group-hover:translate-x-0.5 group-hover:text-fg" />
            </button>
          ))}
        </div>
      )}

      {mode !== "start" && (
        <form
          className="mt-5 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(mode === "login" ? "/api/auth/login" : "/api/auth/signup", mode === "login" ? { email, password } : { email, password, ...payloadOf(draft) });
          }}
        >
          <label className="label">
            Email
            <input className="field" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
          </label>
          <label className="label">
            Password
            <input className="field" type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === "login" ? "current-password" : "new-password"} />
          </label>
          {mode === "signup" && (meta ? <ProfileFields meta={meta} draft={draft} onChange={setDraft} /> : <p className="text-sm text-mute">Loading the profile form…</p>)}
          <button type="submit" disabled={busy || (mode === "signup" && !meta)} className="btn btn-solid h-10 w-full">
            {mode === "login" ? "Log in" : "Create account"}
          </button>
          {mode === "login" && <p className="text-xs text-dim">Shared demo logins are listed in the README (asha@twiggy.test, rohan@twiggy.test, meera@twiggy.test).</p>}
        </form>
      )}
      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-danger/10 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}
    </Dialog>
  );
}
