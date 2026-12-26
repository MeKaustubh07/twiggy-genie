"use client";

import { ArrowRight, Plug } from "lucide-react";
import { useCallback, useState } from "react";
import type { Meta, Profile } from "./api";
import { AuthDialog, type AuthMode } from "./Auth";
import { Bento } from "./landing/Bento";
import { HeroDemo } from "./landing/HeroDemo";
import { Connect, Faq, FinalCta, Footer, HowItWorks, Proof } from "./landing/Sections";
import { Logo, Reveal, ThemeToggle } from "./ui";

const LINKS: Array<[string, string]> = [
  ["Guardrails", "#guardrails"],
  ["How it works", "#how"],
  ["Connect", "#connect"],
  ["FAQ", "#faq"],
];

/** What a signed-out visitor sees: the pitch, a replay of a real order, and one click into the product. */
export function Landing({ meta, onSignedIn }: { meta: Meta | null; onSignedIn: (profile: Profile) => void }) {
  const [auth, setAuth] = useState<AuthMode | null>(null);
  const start = useCallback(() => setAuth("start"), []);
  const close = useCallback(() => setAuth(null), []);

  return (
    <div className="relative isolate">
      <div className="backdrop" aria-hidden="true" />
      <header className="sticky top-3 z-30 px-3">
        <nav aria-label="Main" className="mx-auto flex w-fit max-w-full items-center gap-1 rounded-2xl border border-line bg-surface/85 p-1.5 shadow-lg shadow-black/10 backdrop-blur-md">
          <a href="#top" className="flex items-center gap-2 pr-2 pl-1 font-semibold tracking-tight">
            <Logo size={26} /> Twiggy Genie
          </a>
          <div className="mx-2 hidden items-center md:flex">
            {LINKS.map(([label, href]) => (
              <a key={href} href={href} className="rounded-lg px-3 py-1.5 text-sm text-mute transition-colors hover:text-fg">
                {label}
              </a>
            ))}
          </div>
          <span className="mx-1 hidden h-5 w-px bg-line md:block" />
          <button type="button" onClick={() => setAuth("login")} className="btn btn-quiet hidden sm:inline-flex">
            Sign in
          </button>
          <button type="button" onClick={start} className="btn btn-solid">
            Try Genie
          </button>
          <ThemeToggle />
        </nav>
      </header>

      <main id="top">
        <section className="mx-auto max-w-5xl px-5 pt-16 text-center sm:pt-24">
          <div className="rise chip mx-auto w-fit">
            <Plug size={13} className="text-accent" />
            <span className="sm:hidden">Works with any MCP client</span>
            <span className="hidden sm:inline">Works with Claude Desktop, Cursor and any MCP client</span>
          </div>
          <h1 className="display rise mt-7 text-[clamp(2.75rem,9.4vw,5.25rem)]" style={{ animationDelay: "70ms" }}>
            Order food from any AI assistant, <em className="block">safely.</em>
          </h1>
          <p className="rise mx-auto mt-7 max-w-2xl text-lg leading-relaxed text-mute" style={{ animationDelay: "140ms" }}>
            Twiggy Genie is a food-ordering agent and a remote MCP server. Allergens, diet, budget and your explicit yes are enforced in server code, so no prompt can talk past them.
          </p>
          <div className="rise mt-9 flex flex-wrap justify-center gap-3" style={{ animationDelay: "210ms" }}>
            <button type="button" onClick={start} className="btn btn-lg btn-ember">
              Try Genie now <ArrowRight size={18} />
            </button>
            <a href="#how" className="btn btn-lg btn-outline">
              See how it works
            </a>
          </div>
          <p className="rise mt-4 text-sm text-dim" style={{ animationDelay: "280ms" }}>
            No sign-up needed. Pick a demo profile and start ordering.
          </p>
        </section>

        <Reveal className="mx-auto mt-16 max-w-6xl px-3 sm:mt-20 sm:px-5">
          <HeroDemo />
        </Reveal>

        <Bento />
        <HowItWorks />
        <Connect />
        <Proof />
        <Faq />
        <FinalCta onStart={start} />
      </main>
      <Footer />

      {auth && <AuthDialog meta={meta} mode={auth} onMode={setAuth} onSignedIn={onSignedIn} onClose={close} />}
    </div>
  );
}
