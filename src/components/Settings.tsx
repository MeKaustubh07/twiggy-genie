"use client";

import { KeyRound, TriangleAlert, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api, mcpSnippets, type Meta, type Profile } from "./api";
import { CodeBlock, Dialog, Segmented, useOrigin } from "./ui";

export type SettingsTab = "profile" | "mcp";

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
      <label className="label sm:col-span-2">
        Name
        <input className="field" value={draft.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} />
      </label>
      <label className="label">
        City
        <select className="field" value={draft.city} onChange={(e) => set({ city: e.target.value, area: "" })}>
          {meta.cities.map((c) => (
            <option key={c.name}>{c.name}</option>
          ))}
        </select>
      </label>
      <label className="label">
        Area
        <select className="field" value={draft.area} onChange={(e) => set({ area: e.target.value })}>
          <option value="">City centre</option>
          {areas.map((a) => (
            <option key={a}>{a}</option>
          ))}
        </select>
      </label>
      <label className="label sm:col-span-2">
        Flat / street
        <input className="field" value={draft.address_line} maxLength={120} placeholder="12, 100 Feet Road" onChange={(e) => set({ address_line: e.target.value })} />
      </label>
      <label className="label">
        Diet
        <select className="field" value={draft.diet} onChange={(e) => set({ diet: e.target.value })}>
          <option value="veg">Vegetarian</option>
          <option value="jain">Jain</option>
          <option value="eggetarian">Eggetarian</option>
          <option value="nonveg">Non-vegetarian</option>
        </select>
      </label>
      <label className="label">
        Default budget per order (₹)
        <input className="field" inputMode="numeric" value={draft.budget} placeholder="none" onChange={(e) => set({ budget: e.target.value.replace(/\D/g, "").slice(0, 6) })} />
      </label>
      <div className="label sm:col-span-2">
        Allergens (never added to your cart, no override)
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {meta.allergens.map((a) => {
            const on = draft.allergens.includes(a);
            return (
              <button key={a} type="button" aria-pressed={on} onClick={() => set({ allergens: on ? draft.allergens.filter((x) => x !== a) : [...draft.allergens, a] })} className={`rounded-full border px-3 py-1 text-sm transition-colors ${on ? "border-danger/40 bg-danger/10 text-danger" : "border-line bg-raised text-mute hover:border-line-strong hover:text-fg"}`}>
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

const TABS: Array<{ value: SettingsTab; label: string }> = [
  { value: "profile", label: "Profile and safety" },
  { value: "mcp", label: "Connect an AI assistant" },
];

interface Props {
  meta: Meta;
  profile: Profile;
  tab: SettingsTab;
  onTab: (tab: SettingsTab) => void;
  onSaved: (profile: Profile) => void;
  onClose: () => void;
}

export function Settings({ meta, profile, tab, onTab, onSaved, onClose }: Props) {
  const [draft, setDraft] = useState(draftOf(profile));
  const [status, setStatus] = useState("");
  const [tokens, setTokens] = useState<TokenRow[]>([]);
  const [secret, setSecret] = useState("");
  const origin = useOrigin();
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

  return (
    <Dialog label="Settings" onClose={onClose} wide>
      <div className="mb-5 flex items-center gap-2">
        <Segmented value={tab} options={TABS} onChange={onTab} />
        <button type="button" onClick={onClose} aria-label="Close" className="btn btn-quiet btn-icon ml-auto shrink-0">
          <X size={16} />
        </button>
      </div>
      {tab === "profile" ? (
        <>
          <ProfileFields meta={meta} draft={draft} onChange={setDraft} />
          {profile.unverifiable_allergens.length > 0 && (
            <p className="mt-3 flex gap-2 rounded-xl bg-warn/10 px-3 py-2 text-xs text-warn">
              <TriangleAlert size={14} className="mt-px shrink-0" />
              The menu data has no tag for: {profile.unverifiable_allergens.join(", ")}. Twiggy cannot check these for you.
            </p>
          )}
          <div className="mt-5 flex items-center gap-3">
            <button type="button" onClick={() => void save()} className="btn btn-solid shrink-0">
              Save profile
            </button>
            <span className="text-xs text-mute">{status}</span>
          </div>
        </>
      ) : (
        <>
          <p className="text-sm leading-relaxed text-mute">
            The same tools Genie uses are served at <code className="font-mono text-fg">{origin}/mcp</code> over Streamable HTTP. A token acts as you: your diet, allergens, budget and confirmation rules apply to whatever assistant holds it.
          </p>
          <div className="mt-4 flex items-center gap-3">
            <button type="button" onClick={() => void create()} className="btn btn-solid">
              <KeyRound size={15} /> Create a token
            </button>
            <span className="text-xs text-dim">
              {tokens.length} active token{tokens.length === 1 ? "" : "s"}
            </span>
          </div>
          {secret && (
            <div className="mt-3 rounded-xl border border-ok/35 bg-ok/10 p-3">
              <code className="block font-mono text-xs break-all text-fg">{secret}</code>
              <span className="mt-1.5 block text-xs text-ok">Copy it now. Only its hash is stored, so it cannot be shown again.</span>
            </div>
          )}
          <div className="mt-4 space-y-3">
            {mcpSnippets(origin, secret || "<YOUR_TOKEN>").map((snippet) => (
              <CodeBlock key={snippet.key} title={`${snippet.label} · ${snippet.title}`} code={snippet.code} />
            ))}
          </div>
          {tokens.length > 0 && (
            <ul className="mt-4 divide-y divide-line rounded-xl border border-line text-xs text-mute">
              {tokens.map((t) => (
                <li key={t.token_id} className="flex items-center gap-2 px-3 py-2">
                  <code className="font-mono text-fg">…{t.ends_with}</code>
                  <span className="min-w-0 truncate">
                    {t.label} · {t.last_used_at ? `last used ${new Date(t.last_used_at).toLocaleString("en-IN")}` : "never used"}
                  </span>
                  <button type="button" className="ml-auto shrink-0 text-danger underline-offset-2 hover:underline" onClick={() => void api(`/api/tokens/${t.token_id}`, { method: "DELETE" }).then(loadTokens)}>
                    Revoke
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Dialog>
  );
}
