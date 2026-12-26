import { getProfile } from "@/auth/users";
import type { CartView } from "@/commerce/cart";
import { config } from "@/lib/config";
import { exec, type TurnContext } from "./exec";
import { decide, languageOf, suggestionsFor } from "./gate";
import { byHealth, costUsd, forProvider, LlmError, markFailed, markHealthy, modelKey, providers, requestTimeoutMs, streamChat, type ChatMessage, type Provider, type TaggedMessage, type Usage } from "./llm";
import { phrases } from "./phrases";
import { systemPrompt } from "./prompt";
import { rulesBrain, say, type BrainContext } from "./rules";
import { loadSession, messagesToday, saveTurn, sessionMessages, type StoredMessage } from "./session";
import { modelView, openToolbox } from "./tools";
import type { GenieEvent, TurnStats } from "./types";

const MAX_STEPS = 8;
const CLAIMS_PLACED = /\b(order (has been|is|was) (placed|confirmed)|placed your order|i('ve| have) placed|order placed|on its way)\b/i;

export interface TurnInput {
  userId: string;
  sessionId?: string | null;
  message: string;
  /** Force the rule-based planner (used by evals to compare the two planners). */
  brain?: "rules" | "auto";
  now?: Date;
}

/**
 * One chat turn. Order of authority, highest first:
 *   1. the gate (pure code) decides yes / no / clarify / plan;
 *   2. the guarded executor decides which tool calls are allowed;
 *   3. a planner (the model, or the rules when no model is available) chooses what to try.
 * The planner is the only replaceable part, and it is the only part that cannot place an order.
 */
export async function* runTurn(input: TurnInput): AsyncGenerator<GenieEvent> {
  const started = Date.now();
  const now = input.now ?? new Date();
  const message = input.message.trim().slice(0, 1000);
  const profile = await getProfile(input.userId);
  const session = await loadSession(input.userId, input.sessionId);
  yield { type: "session", session_id: session.id };
  const state = session.state;
  const speak = phrases(languageOf(message) === "hinglish" ? "hinglish" : state.lang);

  if ((await messagesToday(input.userId)) >= config.dailyChatLimit) {
    yield* say(speak.dailyLimit);
    yield { type: "done", stats: { brain: "limit", tool_calls: 0, latency_ms: Date.now() - started, input_tokens: 0, output_tokens: 0, cost_usd: 0, route: "limit" } };
    return;
  }

  const toolbox = await openToolbox(input.userId);
  const ctx: TurnContext = { userId: input.userId, message, state, toolbox, trace: [], userSaidYes: false, cartChanged: false, orderPlaced: false };
  const stored: StoredMessage = { role: "assistant", content: "" };
  const stats: TurnStats = { brain: "code", tool_calls: 0, latency_ms: 0, input_tokens: 0, output_tokens: 0, cost_usd: 0, route: "plan" };
  let text = "";

  /** Passes events through to the caller while recording what the transcript needs. */
  async function* relay<R>(source: AsyncGenerator<GenieEvent, R>): AsyncGenerator<GenieEvent, R> {
    for (;;) {
      const step = await source.next();
      if (step.done) return step.value;
      const event = step.value;
      if (event.type === "text") text += event.delta;
      if (event.type === "preview") stored.preview = event.preview;
      if (event.type === "order") stored.order_id = event.order.order_id;
      if (event.type === "suggestions" || event.type === "clarify") stored.options = event.options;
      yield event;
    }
  }

  try {
    state.turn += 1;
    state.lang = languageOf(message) === "hinglish" ? "hinglish" : "en";
    if (state.pending && new Date(state.pending.expiresAt).getTime() <= now.getTime()) state.pending = null;
    // The gate needs to know whether there is anything to edit. Read straight from the MCP server; not shown in the trace.
    const cart = (await toolbox.call("view_cart")).data.cart as CartView;
    const decision = decide({ message, state, cartIsEmpty: cart.is_empty, now });
    stats.route = decision.kind;

    if (decision.kind === "confirm_yes") {
      ctx.userSaidYes = true;
      const placed = yield* relay(exec(ctx, "place_order"));
      if (placed.ok) yield* relay(say(speak.placed(placed.data)));
      else if (placed.error?.code === "RECONFIRMATION_REQUIRED") {
        yield* relay(say(speak.reconfirm(state.pending?.total ?? 0, typeof placed.error.budget_limit === "number" && (state.pending?.total ?? 0) > placed.error.budget_limit ? placed.error.budget_limit : null)));
        yield* relay(options(["Yes, place it", "No, cancel"]));
      } else if (state.pending === null && !cart.is_empty) {
        ctx.userSaidYes = false;
        const again = yield* relay(exec(ctx, "preview_order"));
        yield* relay(say(again.ok ? `${speak.stalePreview}\n\n${speak.preview(again.data)}` : (again.error?.message ?? placed.error?.message ?? "I could not place that order.")));
      } else yield* relay(say(placed.error?.message ?? "I could not place that order."));
    } else if (decision.kind === "confirm_no") {
      state.pending = null;
      yield* relay(say(speak.notPlaced));
    } else if (decision.kind === "clarify") {
      state.clarified = true;
      const question = decision.reason === "nothing_to_edit" ? speak.nothingToEdit : speak.tooVague;
      yield* relay(say(question));
      yield* relay(options(decision.reason === "nothing_to_edit" ? ["My usual", ...suggestionsFor(profile.diet, now).slice(0, 2)] : suggestionsFor(profile.diet, now), question));
    } else {
      // A cap the user states in chat applies to this order until it is placed or the cart is cleared.
      if (decision.parsed.maxPrice !== null && !decision.command) state.maxTotal = decision.parsed.maxPrice;
      if (decision.parsed.quantity !== null && !decision.edit && !decision.command) state.wantedQuantity = decision.parsed.quantity;
      const brain: BrainContext = { ...ctx, decision, cart, now };
      // Exact commands (track, cancel, cart, checkout, usual) never need a model: the rules answer instantly and for free.
      const exact = decision.acceptOffer || (decision.command !== null && decision.command !== "greeting" && decision.command !== "help");
      const chain = input.brain === "rules" || exact ? [] : byHealth(providers());
      const used = chain.length ? yield* relay(llmBrain(brain, chain, profile, session.id, stats)) : null;
      if (!used) {
        stats.brain = "rules";
        yield* relay(rulesBrain(brain));
      }
      Object.assign(ctx, { cartChanged: brain.cartChanged, orderPlaced: brain.orderPlaced });
      // Post-conditions that hold whatever the planner said.
      if (used && brain.cartChanged && state.pending === null) {
        const latest = (await toolbox.call("view_cart")).data.cart as CartView;
        if (!latest.is_empty) {
          const preview = yield* relay(exec(brain, "preview_order"));
          if (preview.ok) yield* relay(say(`\n\n${speak.preview(preview.data)}`));
        }
      }
      if (used && CLAIMS_PLACED.test(text) && !brain.orderPlaced) yield* relay(say("\n\n(To be clear: nothing has been placed yet. I only place an order after you say yes to the preview.)"));
      // When the model searched and left the choice to the user, they get the same tappable answers the rules planner gives: the dishes it just offered.
      const searched = ctx.trace.some((t) => t.name === "search_restaurants" || t.name === "get_menu");
      if (used && searched && !brain.cartChanged && !stored.options && state.asked?.turn !== state.turn) {
        const said = text.toLowerCase();
        const named = state.shown.filter((d) => said.includes(d.name.replace(/\s*\(.*\)\s*$/, "").toLowerCase()));
        // A restaurant name that matched nothing: the choices are the close names, not dishes.
        const choices = brain.didYouMean?.length ? brain.didYouMean.map((name) => `Order from ${name}`) : (named.length ? named : state.shown).slice(0, 3).map((d) => d.name);
        if (choices.length > 0) {
          yield* relay(options(choices));
          state.asked = { kind: "choice", turn: state.turn };
        }
      }
      if (state.asked?.kind === "confirm" && state.asked.turn === state.turn && !stored.options) yield* relay(options(["Yes, place it", "No, not yet"]));
    }
  } catch (error) {
    console.error("genie turn failed", error);
    yield* relay(say(text ? "\n\nSomething went wrong on my side. Nothing was ordered." : "Something went wrong on my side. Nothing was ordered. Please try again."));
  } finally {
    // Every question lives for exactly one reply: what Genie did not ask in this turn is off the table,
    // so a later "yes" can never be matched to an old preview or an old replace-cart offer.
    if (state.asked && state.asked.turn !== state.turn) state.asked = null;
    if (state.asked?.kind !== "confirm") state.pending = null;
    if (state.asked?.kind !== "offer") state.offer = null;
    Object.assign(stats, { tool_calls: toolbox.calls, latency_ms: Date.now() - started });
    Object.assign(stored, { content: text, trace: ctx.trace, stats });
    await saveTurn(session.id, input.userId, state, [{ role: "user", content: message }, stored]).catch((e) => console.error("saveTurn failed", e));
    await toolbox.close();
  }
  yield { type: "done", stats };
}

async function* options(list: string[], question?: string): AsyncGenerator<GenieEvent, void> {
  yield question ? { type: "clarify", question, options: list } : { type: "suggestions", options: list };
}

/**
 * The model-driven planner. It sees every tool except place_order, a compact view of each
 * result (no restaurant prose, no confirmation id) and a STATE block rebuilt by code.
 * Returns false if no provider could start the turn, so the caller can use the rules instead.
 */
async function* llmBrain(ctx: BrainContext, chain: Provider[], profile: Awaited<ReturnType<typeof getProfile>>, sessionId: string, stats: TurnStats): AsyncGenerator<GenieEvent, boolean> {
  const tools = ctx.toolbox.definitions.filter((t) => t.name !== "place_order");
  const past = await sessionMessages(sessionId, ctx.userId, 12);
  const messages: TaggedMessage[] = [
    { role: "system", content: systemPrompt(profile, ctx.state, ctx.cart, ctx.now) },
    ...past.filter((m) => m.content).map((m) => ({ role: m.role, content: m.content.slice(0, 1500) }) as ChatMessage),
    { role: "user", content: ctx.message },
  ];
  let providerIndex = 0;
  let acted = false;
  // One turn must finish well inside the hosting platform's 60-second limit for a request, slow models and fallbacks included.
  const deadline = Date.now() + (Number(process.env.GENIE_TURN_BUDGET_MS) || 45_000);

  for (let step = 0; step < MAX_STEPS; step++) {
    let final: { message: ChatMessage; usage: Usage } | null = null;
    while (!final && providerIndex < chain.length) {
      const left = deadline - Date.now();
      if (left < 2_000) break; // out of time: the rules take the turn if nothing was done yet, otherwise Genie stops here
      const provider = chain[providerIndex];
      let streamed = false;
      try {
        for await (const chunk of streamChat(provider, { messages: forProvider(messages, provider), tools, timeoutMs: Math.min(left, requestTimeoutMs()) })) {
          if (chunk.type === "text") {
            streamed = true;
            yield { type: "text", delta: chunk.delta };
          } else final = chunk;
        }
        if (final) {
          markHealthy(provider);
          (final.message as TaggedMessage).by = modelKey(provider);
          stats.brain = modelKey(provider);
          stats.input_tokens += final.usage.input;
          stats.output_tokens += final.usage.output;
          stats.cost_usd += costUsd(provider, final.usage);
        }
      } catch (error) {
        console.error("llm provider failed", provider.name, provider.model, error instanceof Error ? error.message.slice(0, 200) : error);
        markFailed(provider, error instanceof LlmError ? error.status : undefined, error instanceof LlmError ? error.retryAfterMs : undefined);
        final = null;
        if (streamed) {
          yield { type: "notice", message: "The language model dropped the connection mid-reply." };
          return true;
        }
        providerIndex += 1;
      }
    }
    if (!final) {
      if (!acted) return false; // nothing done yet: let the rule-based planner take the whole turn
      yield { type: "notice", message: "The language model is unavailable or too slow right now, so I stopped here. Your cart is as shown." };
      return true;
    }
    messages.push(final.message);
    const calls = final.message.tool_calls ?? [];
    if (calls.length === 0) return true;
    for (const call of calls) {
      let args: Record<string, unknown> = {};
      try {
        args = call.function.arguments ? JSON.parse(call.function.arguments) : {};
      } catch {
        messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify({ error: { code: "VALIDATION", message: "Arguments were not valid JSON." } }) });
        continue;
      }
      acted = true;
      const outcome = yield* exec(ctx, call.function.name, args);
      messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(modelView(call.function.name, outcome)) });
    }
  }
  return true;
}

