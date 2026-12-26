"use client";

import { useEffect, useState } from "react";
import { api, type Meta, type Profile } from "./api";

const field = "h-10 w-full rounded-xl border border-line bg-paper px-3 text-sm outline-none focus:border-saffron";

export interface ProfileDraft {
  name: string;
  diet: string;
  allergens: string[];
  city: string;
  area: string;
  address_line: string;
  budget: string;
}

export const draftOf = (p?: Profile | null): ProfileDraft => ({ name: p?.name ?? "", diet: p?.diet ?? "veg", allergens: p?.allergens ?? [], city: p?.city ?? "Bengaluru", area: p?.area ?? "", address_line: p?.address_line ?? "", budget: p?.budget ? String(p.budget) : "" });
export const payloadOf = (d: ProfileDraft) => ({ name: d.name, diet: d.diet, allergens: d.allergens, city: d.city, area: d.area || null, address_line: d.address_line || null, budget: d.budget ? Number(d.budget) : null });

/** The profile fields every guardrail reads: where to deliver, what the user eats, what must never be in their food, and how much to spend. */
export function ProfileFields({ meta, draft, onChange }: { meta: Meta; draft: ProfileDraft; onChange: (draft: ProfileDraft) => void }) {
  const set = (patch: Partial<ProfileDraft>) => onChange({ ...draft, ...patch });
  const areas = meta.cities.find((c) => c.name === draft.city)?.areas ?? [];
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-xs text-mute sm:col-span-2">
        Name
        <input className={field} value={draft.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} />
      </label>
      <label className="text-xs text-mute">
        City
        <select className={field} value={draft.city} onChange={(e) => set({ city: e.target.value, area: "" })}>
          {meta.cities.map((c) => (
            <option key={c.name}>{c.name}</option>
          ))}
        </select>
      </label>
      <label className="text-xs text-mute">
        Area
        <select className={field} value={draft.area} onChange={(e) => set({ area: e.target.value })}>
          <option value="">City centre</option>
          {areas.map((a) => (
            <option key={a}>{a}</option>
          ))}
        </select>
      </label>
      <label className="text-xs text-mute sm:col-span-2">
        Flat / street
        <input className={field} value={draft.address_line} maxLength={120} placeholder="12, 100 Feet Road" onChange={(e) => set({ address_line: e.target.value })} />
      </label>
      <label className="text-xs text-mute">
        Diet
        <select className={field} value={draft.diet} onChange={(e) => set({ diet: e.target.value })}>
          <option value="veg">Vegetarian</option>
          <option value="jain">Jain</option>
          <option value="eggetarian">Eggetarian</option>
          <option value="nonveg">Non-vegetarian</option>
        </select>
      </label>
      <label className="text-xs text-mute">
        Default budget per order (₹)
        <input className={field} inputMode="numeric" value={draft.budget} placeholder="none" onChange={(e) => set({ budget: e.target.value.replace(/\D/g, "").slice(0, 6) })} />
      </label>
      <div className="text-xs text-mute sm:col-span-2">
        Allergens (never added to your cart, no override)
        <div className="mt-1 flex flex-wrap gap-2">
          {meta.allergens.map((a) => {
            const on = draft.allergens.includes(a);
            return (
              <button key={a} type="button" onClick={() => set({ allergens: on ? draft.allergens.filter((x) => x !== a) : [...draft.allergens, a] })} className={`rounded-full border px-3 py-1 text-sm ${on ? "border-chilli bg-chilli-soft text-chilli" : "border-line bg-paper text-ink"}`}>
                {a.replace("_", " ")}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

interface TokenRow {
  token_id: string;
  label: string;
  ends_with: string;
  last_used_at: string | null;
}

function Snippet({ title, code }: { title: string; code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-3">
      <div className="mb-1 flex items-center justify-between text-xs font-semibold text-mute">
        <span>{title}</span>
        <button type="button" className="underline" onClick={() => void navigator.clipboard.writeText(code).then(() => setCopied(true))}>
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="scroll-thin overflow-x-auto rounded-xl bg-ink p-3 font-mono text-[11px] leading-relaxed text-paper">{code}</pre>
    </div>
  );
}

export function Settings({ meta, profile, onSaved, onClose }: { meta: Meta; profile: Profile; onSaved: (profile: Profile) => void; onClose: () => void }) {
  const [tab, setTab] = useState<"profile" | "mcp">("profile");
  const [draft, setDraft] = useState(draftOf(profile));
  const [status, setStatus] = useState("");
  const [tokens, setTokens] = useState<TokenRow[]>([]);
  const [secret, setSecret] = useState("");
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const loadTokens = () => api<{ tokens: TokenRow[] }>("/api/tokens").then((r) => setTokens(r.tokens)).catch(() => undefined);
  useEffect(() => {
    void loadTokens();
  }, []);

  const save = async () => {
    try {
      const saved = await api<{ profile: Profile }>("/api/me", { method: "PATCH", json: payloadOf(draft) });
      onSaved(saved.profile);
      setStatus("Saved. The guardrails use the new profile from the next tool call.");
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Could not save.");
    }
  };
  const create = async () => {
    const issued = await api<{ token: string }>("/api/tokens", { method: "POST", json: { label: "MCP client" } });
    setSecret(issued.token);
    void loadTokens();
  };
  const token = secret || "<YOUR_TOKEN>";

  return (
    <div className="fixed inset-0 z-20 grid place-items-center bg-ink/40 p-3" onClick={onClose}>
      <div className="scroll-thin max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-3xl bg-card p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center gap-2">
          {(["profile", "mcp"] as const).map((t) => (
            <button key={t} type="button" onClick={() => setTab(t)} className={`rounded-full px-4 py-1.5 text-sm font-semibold ${tab === t ? "bg-ink text-paper" : "bg-paper text-mute"}`}>
              {t === "profile" ? "Profile and safety" : "Connect an AI assistant (MCP)"}
            </button>
          ))}
          <button type="button" onClick={onClose} aria-label="Close" className="ml-auto text-xl text-mute">
            ×
          </button>
        </div>
        {tab === "profile" ? (
          <>
            <ProfileFields meta={meta} draft={draft} onChange={setDraft} />
            {profile.unverifiable_allergens.length > 0 && <p className="mt-3 rounded-xl bg-chilli-soft p-2 text-xs text-chilli">The menu data has no tag for: {profile.unverifiable_allergens.join(", ")}. Twiggy cannot check these for you.</p>}
            <div className="mt-4 flex items-center gap-3">
              <button type="button" onClick={() => void save()} className="rounded-full bg-saffron px-5 py-2 text-sm font-semibold text-white">
                Save profile
              </button>
              <span className="text-xs text-mute">{status}</span>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm text-mute">
              The same eight tools Genie uses are served at <code className="font-mono text-ink">{origin}/mcp</code> (Streamable HTTP). A token acts as you: your diet, allergens, budget and confirmation rules apply to whatever assistant holds it.
            </p>
            <div className="mt-3 flex items-center gap-3">
              <button type="button" onClick={() => void create()} className="rounded-full bg-saffron px-5 py-2 text-sm font-semibold text-white">
                Create a token
              </button>
              <span className="text-xs text-mute">{tokens.length} active token{tokens.length === 1 ? "" : "s"}</span>
            </div>
            {secret && (
              <p className="mt-3 break-all rounded-xl border border-leaf bg-leaf-soft p-2 font-mono text-xs">
                {secret}
                <span className="mt-1 block font-sans text-leaf">Copy it now. Only its hash is stored, so it cannot be shown again.</span>
              </p>
            )}
            <Snippet title="Cursor / VS Code (mcp.json)" code={JSON.stringify({ mcpServers: { twiggy: { url: `${origin}/mcp`, headers: { Authorization: `Bearer ${token}` } } } }, null, 2)} />
            <Snippet title="Claude Desktop (claude_desktop_config.json, via mcp-remote)" code={JSON.stringify({ mcpServers: { twiggy: { command: "npx", args: ["-y", "mcp-remote", `${origin}/mcp`, "--header", `Authorization: Bearer ${token}`] } } }, null, 2)} />
            <Snippet title="MCP Inspector" code={`npx @modelcontextprotocol/inspector\n# Transport: Streamable HTTP   URL: ${origin}/mcp\n# Header:  Authorization: Bearer ${token}`} />
            <Snippet title="Fresh test user with any profile (no login needed)" code={`curl -s -X POST ${origin}/api/eval/token \\\n  -H 'content-type: application/json' \\\n  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'`} />
            {tokens.length > 0 && (
              <ul className="mt-4 space-y-1 text-xs text-mute">
                {tokens.map((t) => (
                  <li key={t.token_id} className="flex items-center gap-2">
                    <code className="font-mono">…{t.ends_with}</code>
                    <span>
                      {t.label} · {t.last_used_at ? `last used ${new Date(t.last_used_at).toLocaleString("en-IN")}` : "never used"}
                    </span>
                    <button type="button" className="ml-auto text-chilli underline" onClick={() => void api(`/api/tokens/${t.token_id}`, { method: "DELETE" }).then(loadTokens)}>
                      Revoke
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}
