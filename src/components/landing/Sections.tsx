"use client";

import { ArrowRight, ArrowUp, ExternalLink, Mic, Plus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { mcpSnippets } from "../api";
import { PERSONAS } from "../Auth";
import { CodeBlock, Logo, Reveal, Segmented, useOrigin } from "../ui";

export const REPOSITORY = "https://github.com/MeKaustubh07/twiggy-genie";

/** Section heading: a small label, a tight sans line, then the emphasised phrase in italic serif. */
export function SectionHead({ eyebrow, title, italic, body }: { eyebrow: string; title: string; italic: string; body?: string }) {
  return (
    <Reveal className="mx-auto max-w-3xl px-2 text-center">
      <p className="eyebrow">{eyebrow}</p>
      <h2 className="display mt-4 text-[clamp(2rem,5.6vw,3.25rem)]">
        {title} <em className="block">{italic}</em>
      </h2>
      {body && <p className="mx-auto mt-5 max-w-xl text-[17px] leading-relaxed text-mute">{body}</p>}
    </Reveal>
  );
}

function Step({ number, title, body, delay, children }: { number: number; title: string; body: string; delay: number; children: ReactNode }) {
  return (
    <Reveal delay={delay} className="card flex flex-col p-4">
      <div className="flex min-h-[11.5rem] items-center justify-center rounded-xl border border-line bg-bg/60 p-4">{children}</div>
      <div className="p-2 pt-5">
        <span className="grid h-6 w-6 place-items-center rounded-full bg-solid text-xs font-semibold text-solid-ink">{number}</span>
        <h3 className="mt-3 text-[17px] font-semibold tracking-tight">{title}</h3>
        <p className="mt-1.5 text-sm leading-relaxed text-mute">{body}</p>
      </div>
    </Reveal>
  );
}

export function HowItWorks() {
  return (
    <section id="how" className="mx-auto max-w-6xl px-3 pt-28 sm:px-5 sm:pt-40">
      <SectionHead eyebrow="How it works" title="Three steps to dinner." italic="One of them is your yes." />
      <div className="mt-12 grid gap-3 md:grid-cols-3">
        <Step number={1} delay={0} title="Pick a profile" body="Start as Asha, Rohan or Meera, or sign up with your own diet, allergies, address and budget. Every rule reads from it.">
          <div className="w-full max-w-xs space-y-2">
            {PERSONAS.map((p) => (
              <div key={p.key} className="flex items-center gap-2.5 rounded-xl border border-line bg-surface px-3 py-2 text-sm">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent/15 text-xs font-semibold text-accent">{p.name[0]}</span>
                <span className="font-medium">{p.name}</span>
                <span className="tag ml-auto">{p.tags[0]}</span>
                <span className="tag tag-danger">no {p.avoid}</span>
              </div>
            ))}
          </div>
        </Step>
        <Step number={2} delay={80} title="Say what you want" body="Genie searches, checks every dish against your profile and fills the cart. If the request is unclear it asks one question first.">
          <div className="flex w-full max-w-xs items-center gap-1.5 rounded-2xl border border-line bg-raised p-1.5 text-sm">
            <span className="btn btn-icon text-mute">
              <Mic size={16} />
            </span>
            <span className="min-w-0 flex-1 truncate">Something spicy under ₹250</span>
            <span className="btn btn-icon btn-accent">
              <ArrowUp size={16} strokeWidth={2.5} />
            </span>
          </div>
        </Step>
        <Step number={3} delay={160} title="Say yes" body="You always see a preview first. Nothing is placed until you confirm, and you can track the order or cancel it afterwards.">
          <div className="w-full max-w-xs rounded-xl border border-line bg-surface text-sm">
            <div className="flex justify-between border-b border-dashed border-line px-3 py-2">
              <span className="text-mute">1 × Masala Dosa (Large)</span>
              <span className="tabular-nums">₹272</span>
            </div>
            <div className="flex items-center justify-between px-3 py-2.5">
              <span className="text-xs text-dim">About 31 min</span>
              <span className="btn btn-accent h-8 rounded-full">Yes, place it</span>
            </div>
          </div>
        </Step>
      </div>
    </section>
  );
}

const TOOLS: Array<[string, string]> = [
  ["search_restaurants", "Find open restaurants and safe dishes"],
  ["get_menu", "Read one restaurant's menu"],
  ["add_to_cart", "Add a dish, after the safety checks"],
  ["view_cart", "See the cart, total and ETA"],
  ["preview_order", "Get a single-use confirmation id"],
  ["place_order", "Place it, only with that id"],
  ["track_order", "Follow the order"],
  ["cancel_order", "Cancel while it is still possible"],
];

export function Connect() {
  const origin = useOrigin();
  const snippets = mcpSnippets(origin, "<YOUR_TOKEN>");
  const [key, setKey] = useState(snippets[0].key);
  const active = snippets.find((s) => s.key === key) ?? snippets[0];
  return (
    <section id="connect" className="mx-auto max-w-6xl px-3 pt-28 sm:px-5 sm:pt-40">
      <SectionHead eyebrow="MCP server" title="Bring your own assistant." italic="Same tools, same rules." body="Genie is only one client. Claude Desktop, Cursor or any MCP client can order through the same server with a personal token, and every guardrail still applies." />
      <Reveal className="mt-12 grid gap-3 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="card min-w-0 p-4 sm:p-5">
          <Segmented value={key} options={snippets.map((s) => ({ value: s.key, label: s.label }))} onChange={setKey} />
          <div className="mt-4">
            <CodeBlock title={active.title} code={active.code} />
          </div>
          <p className="mt-3 text-xs text-dim">Create a token under Connect MCP once you are signed in. Streamable HTTP, bearer token per user.</p>
        </div>
        <div className="card p-4 sm:p-5">
          <p className="eyebrow">The eight ordering tools</p>
          <ul className="mt-3 space-y-2.5">
            {TOOLS.map(([name, what]) => (
              <li key={name} className="text-sm">
                <code className="font-mono text-[13px] font-medium">{name}</code>
                <span className="block text-xs text-dim">{what}</span>
              </li>
            ))}
          </ul>
        </div>
      </Reveal>
    </section>
  );
}

const PROOF: Array<[string, string]> = [
  ["12", "typed MCP tools, each with input and output schemas"],
  ["74", "automated tests, run on Postgres"],
  ["40/40", "sample ordering intents completed in the evals"],
  ["0", "guardrail violations across those runs"],
];

export function Proof() {
  return (
    <section className="mx-auto max-w-6xl px-3 pt-28 sm:px-5 sm:pt-40">
      <Reveal className="card grid grid-cols-2 gap-px overflow-hidden bg-line lg:grid-cols-4">
        {PROOF.map(([figure, label]) => (
          <div key={label} className="bg-surface p-5 sm:p-7">
            <div className="display text-4xl whitespace-nowrap tabular-nums sm:text-5xl">{figure}</div>
            <p className="mt-2.5 text-sm text-mute">{label}</p>
          </div>
        ))}
      </Reveal>
      <p className="mt-4 text-center text-xs text-dim">
        Measured on this codebase. The eval reports and the test suite are in the{" "}
        <a href={REPOSITORY} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-fg">
          repository
        </a>
        .
      </p>
    </section>
  );
}

const QUESTIONS: Array<[string, string]> = [
  ["Why does the confirmation id live in code and not in the prompt?", "A prompt is a request; code is a rule. preview_order stores a single-use id bound to your account, the exact cart and a ten-minute window. place_order checks all of it on the server, so no wording can place an order you did not confirm."],
  ["How does Genie decide whether to ask or to act?", "A small gate written in plain code reads your message first. A yes or a no to a pending question is handled by that code, not by the model. An ambiguous request gets one clarifying question. Everything else goes to the planner, which chooses tool calls."],
  ["What happens above ₹2,000 or over my budget?", "The first place_order is always refused with RECONFIRMATION_REQUIRED, even if the caller says you already agreed. Only a second, explicit yes places the order."],
  ["Can a restaurant's description change my order?", "No. Text that comes from restaurants is cleaned of instruction-like content before any model reads it, and tool results are treated as data, never as commands."],
  ["Which model does Genie use?", "Gemini, with automatic fallback to other providers, and a rule-based planner that needs no key at all. Whichever one plans the turn, the same server-side guardrails apply."],
  ["Is real food ordered, or real money charged?", "No. Restaurants and menus come from the challenge dataset, and deliveries are simulated. Nothing is charged."],
];

export function Faq() {
  return (
    <section id="faq" className="mx-auto max-w-3xl px-5 pt-28 sm:pt-40">
      <SectionHead eyebrow="FAQ" title="Questions," italic="answered." />
      <Reveal className="mt-10 divide-y divide-line border-y border-line">
        {QUESTIONS.map(([question, answer]) => (
          <details key={question} className="faq group">
            <summary className="flex items-center gap-4 py-5 text-[17px] font-medium transition-colors hover:text-accent">
              <span className="flex-1">{question}</span>
              <Plus size={18} className="faq-plus shrink-0 text-dim" />
            </summary>
            <p className="pr-8 pb-5 leading-relaxed text-mute">{answer}</p>
          </details>
        ))}
      </Reveal>
    </section>
  );
}

export function FinalCta({ onStart }: { onStart: () => void }) {
  return (
    <section className="mx-auto max-w-3xl px-5 pt-32 pb-28 text-center sm:pt-44 sm:pb-36">
      <Reveal>
        <Logo size={84} />
        <h2 className="display mt-9 text-[clamp(2.25rem,6vw,3.5rem)]">
          Hungry? <em className="block">Just say so.</em>
        </h2>
        <p className="mx-auto mt-5 max-w-md text-[17px] text-mute">Pick a demo profile and place an order. Deliveries are simulated, so nothing is charged.</p>
        <button type="button" onClick={onStart} className="btn btn-lg btn-ember mt-9">
          Try Genie now <ArrowRight size={18} />
        </button>
      </Reveal>
    </section>
  );
}

const FOOTER_LINKS: Array<{ title: string; links: Array<{ label: string; href: string; external?: boolean }> }> = [
  {
    title: "Product",
    links: [
      { label: "Guardrails", href: "#guardrails" },
      { label: "How it works", href: "#how" },
      { label: "Connect", href: "#connect" },
      { label: "FAQ", href: "#faq" },
    ],
  },
  {
    title: "Developers",
    links: [
      { label: "Source code", href: REPOSITORY, external: true },
      { label: "Architecture", href: `${REPOSITORY}/blob/main/ARCHITECTURE.md`, external: true },
      { label: "Health check", href: "/api/health", external: true },
    ],
  },
];

export function Footer() {
  return (
    <footer className="mx-auto w-full max-w-6xl border-t border-line px-5 py-12">
      <div className="flex flex-col gap-10 md:flex-row">
        <div className="max-w-xs">
          <div className="flex items-center gap-2 font-semibold">
            <Logo size={24} /> Twiggy Genie
          </div>
          <p className="mt-3 text-sm text-mute">Order food from any AI assistant, with the safety rules enforced in code.</p>
        </div>
        <div className="flex gap-16 md:ml-auto">
          {FOOTER_LINKS.map((group) => (
            <div key={group.title}>
              <p className="font-mono text-xs text-dim">{group.title}</p>
              <ul className="mt-3 space-y-2.5 text-sm">
                {group.links.map((link) => (
                  <li key={link.label}>
                    <a href={link.href} {...(link.external ? { target: "_blank", rel: "noreferrer" } : {})} className="inline-flex items-center gap-1.5 text-mute transition-colors hover:text-fg">
                      {link.label}
                      {link.external && <ExternalLink size={12} />}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
      <p className="mt-12 text-xs text-dim">Built for India AI Open, Round 2. Restaurants and menus come from the challenge dataset, and deliveries are simulated.</p>
    </footer>
  );
}
