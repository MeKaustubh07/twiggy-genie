/**
 * A small client for any OpenAI-compatible chat-completions endpoint, with streaming and
 * tool calls. Providers are tried in order, so a rate-limited free tier falls through to
 * the next one, and if none answers Genie falls back to its rule-based planner.
 * Each *_MODEL setting may list several models separated by commas: free-tier quotas are
 * per model, so a second model on the same key is a real fallback.
 */
export interface Provider {
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  /** List price in USD per million tokens, used only for the cost estimate in evals. */
  priceIn: number;
  priceOut: number;
}

const num = (value: string | undefined, fallback: number) => (value && Number.isFinite(Number(value)) ? Number(value) : fallback);

export function providers(env: NodeJS.ProcessEnv = process.env): Provider[] {
  if (env.GENIE_BRAIN === "rules") return [];
  const list: Provider[] = [];
  const add = (name: string, key: string | undefined, baseUrl: string, models: string, priceIn: number, priceOut: number) => {
    if (!key?.trim()) return;
    for (const model of models.split(",").map((m) => m.trim()).filter(Boolean)) {
      const free = model.endsWith(":free");
      list.push({ name, apiKey: key.trim(), baseUrl: baseUrl.replace(/\/+$/, ""), model, priceIn: free ? 0 : priceIn, priceOut: free ? 0 : priceOut });
    }
  };
  if (env.LLM_BASE_URL && env.LLM_MODEL) add("custom", env.LLM_API_KEY, env.LLM_BASE_URL, env.LLM_MODEL, num(env.LLM_PRICE_IN, 0), num(env.LLM_PRICE_OUT, 0));
  add("gemini", env.GEMINI_API_KEY, "https://generativelanguage.googleapis.com/v1beta/openai", env.GEMINI_MODEL ?? "gemini-3.5-flash-lite,gemini-2.5-flash", num(env.GEMINI_PRICE_IN, 0.3), num(env.GEMINI_PRICE_OUT, 2.5));
  add("groq", env.GROQ_API_KEY, "https://api.groq.com/openai/v1", env.GROQ_MODEL ?? "llama-3.3-70b-versatile", num(env.GROQ_PRICE_IN, 0.59), num(env.GROQ_PRICE_OUT, 0.79));
  add("openrouter", env.OPENROUTER_API_KEY, "https://openrouter.ai/api/v1", env.OPENROUTER_MODEL ?? "prime-intellect/intellect-4:free,nvidia/nemotron-3.5-lightning:free", num(env.OPENROUTER_PRICE_IN, 0.3), num(env.OPENROUTER_PRICE_OUT, 2.5));
  add("openai", env.OPENAI_API_KEY, "https://api.openai.com/v1", env.OPENAI_MODEL ?? "gpt-4o-mini", num(env.OPENAI_PRICE_IN, 0.15), num(env.OPENAI_PRICE_OUT, 0.6));
  return list;
}

/**
 * A small circuit breaker, per server instance. A provider that just failed is tried last
 * for a while instead of first, so one rate-limited key does not add a failed round trip
 * to every chat turn. It is never skipped outright: if everything is cooling, all are tried.
 */
const coolingUntil = new Map<string, number>();
const keyOf = (p: Provider) => `${p.name}:${p.model}`;

export function markFailed(provider: Provider, status: number | undefined, retryAfterMs?: number, now: number = Date.now()): void {
  // 429: quota. The provider usually says when to come back (seconds for a per-minute quota, hours for a daily one);
  // without a hint, a minute. 401/403/404: wrong key or retired model, will not fix itself soon.
  const seconds = status === 429 ? Math.min(Math.max((retryAfterMs ?? 60_000) / 1000, 5), 1800) : status === 401 || status === 403 || status === 404 ? 600 : 30;
  coolingUntil.set(keyOf(provider), now + seconds * 1000);
}

export function markHealthy(provider: Provider): void {
  coolingUntil.delete(keyOf(provider));
}

/** Healthy providers first, in their configured order; cooling ones after them. */
export function byHealth(chain: Provider[], now: number = Date.now()): Provider[] {
  const cooling = (p: Provider) => (coolingUntil.get(keyOf(p)) ?? 0) > now;
  return [...chain.filter((p) => !cooling(p)), ...chain.filter(cooling)];
}

export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
  [extra: string]: unknown;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

/** A message plus the model that wrote it, so a switch of model mid-turn can be detected. */
export type TaggedMessage = ChatMessage & { by?: string };

export const modelKey = (p: Provider) => `${p.name}:${p.model}`;

/**
 * The conversation as one particular model may be sent it. Tool calls written by a different
 * model are flattened to plain text: providers attach private fields to their own tool calls
 * (Gemini rejects a call without its thought signature), so another model's calls cannot be
 * replayed as tool calls after a fallback. The facts survive; the wire format does not.
 */
export function forProvider(messages: TaggedMessage[], provider: Provider): ChatMessage[] {
  const me = modelKey(provider);
  const foreign = new Set<string>();
  const out: ChatMessage[] = [];
  for (const { by, ...message } of messages) {
    if (message.role === "assistant" && message.tool_calls?.length && by !== me) {
      for (const call of message.tool_calls) foreign.add(call.id);
      const calls = message.tool_calls.map((c) => `${c.function.name}(${c.function.arguments})`).join("; ");
      out.push({ role: "assistant", content: `${message.content ?? ""}\n(Tools I called: ${calls})`.trim() });
    } else if (message.role === "tool" && message.tool_call_id && foreign.has(message.tool_call_id)) {
      const previous = out[out.length - 1];
      const text = `(Tool result) ${message.content ?? ""}`;
      // Several results in a row become one user message: some providers insist that roles alternate.
      if (previous?.role === "user" && previous.content?.startsWith("(Tool result)")) previous.content += `\n${text}`;
      else out.push({ role: "user", content: text });
    } else out.push(message);
  }
  return out;
}

export interface Usage {
  input: number;
  output: number;
}

export type LlmChunk = { type: "text"; delta: string } | { type: "final"; message: ChatMessage; usage: Usage };

const KEEP = new Set(["type", "description", "properties", "required", "items", "enum", "minimum", "maximum"]);

/** Reduces a JSON Schema to the subset every provider's function-calling accepts. */
export function portableSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(portableSchema);
  if (!schema || typeof schema !== "object") return schema;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema as Record<string, unknown>)) {
    if (!KEEP.has(key)) continue;
    if (key === "properties") out[key] = Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, portableSchema(v)]));
    else out[key] = key === "items" ? portableSchema(value) : value;
  }
  if (out.type === "object" && !out.properties) out.properties = {};
  return out;
}

export class LlmError extends Error {
  constructor(message: string, readonly status: number, readonly retryAfterMs?: number) {
    super(message);
  }
}

/**
 * What a 429 says about when to come back: a Retry-After header (seconds), Gemini's
 * retryDelay field, or a quota named per day (then: half an hour, the breaker's maximum).
 */
export function retryHint(header: string | null, body: string): { retryAfterMs?: number; quota?: string } {
  const quota = /"quotaId":\s*"([^"]+)"/.exec(body)?.[1] ?? /(free-models-per-(?:day|min))/.exec(body)?.[1];
  const seconds = Number(header) || Number(/"retryDelay":\s*"([\d.]+)s"/.exec(body)?.[1]);
  if (quota && /per-?day/i.test(quota)) return { retryAfterMs: 1_800_000, quota };
  return { retryAfterMs: Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : undefined, quota };
}

export interface ChatRequest {
  messages: ChatMessage[];
  tools: Array<{ name: string; description: string; inputSchema: Record<string, unknown> }>;
  timeoutMs?: number;
}

/** Longest one model request may take, connection and streaming included. */
export const requestTimeoutMs = () => num(process.env.LLM_TIMEOUT_MS, 20_000);

export async function* streamChat(provider: Provider, request: ChatRequest): AsyncGenerator<LlmChunk> {
  const body: Record<string, unknown> = {
    model: provider.model,
    messages: request.messages,
    stream: true,
    stream_options: { include_usage: true },
    temperature: 0.2,
    tools: request.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: portableSchema(t.inputSchema) } })),
    tool_choice: "auto",
  };
  const send = (payload: Record<string, unknown>) =>
    fetch(`${provider.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${provider.apiKey}` },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(request.timeoutMs ?? requestTimeoutMs()),
    });
  let response = await send(body);
  if (response.status === 400) {
    // Some endpoints reject the optional knobs. Retry once with the bare request.
    const { stream_options: _options, temperature: _temperature, ...bare } = body;
    response = await send(bare);
  }
  if (!response.ok || !response.body) {
    const detail = await response.text().catch(() => "");
    const hint = response.status === 429 ? retryHint(response.headers.get("retry-after"), detail) : {};
    const why = hint.quota ? `quota ${hint.quota}${hint.retryAfterMs ? `, retry in ${Math.round(hint.retryAfterMs / 1000)}s` : ""}` : detail.slice(0, 300);
    throw new LlmError(`${provider.name} answered ${response.status}: ${why}`, response.status, hint.retryAfterMs);
  }

  const message: ChatMessage = { role: "assistant", content: "" };
  const calls: ToolCall[] = [];
  const usage: Usage = { input: 0, output: 0 };
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const bytes of response.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(bytes, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      let chunk: Record<string, any>;
      try {
        chunk = JSON.parse(data);
      } catch {
        continue;
      }
      if (chunk.error) throw new LlmError(`${provider.name}: ${JSON.stringify(chunk.error).slice(0, 300)}`, 502);
      if (chunk.usage) {
        usage.input = chunk.usage.prompt_tokens ?? usage.input;
        usage.output = chunk.usage.completion_tokens ?? usage.output;
      }
      const delta = chunk.choices?.[0]?.delta;
      if (!delta) continue;
      if (typeof delta.content === "string" && delta.content) {
        message.content += delta.content;
        yield { type: "text", delta: delta.content };
      }
      for (const part of delta.tool_calls ?? []) {
        const index: number = part.index ?? calls.length;
        const call = (calls[index] ??= { id: "", type: "function", function: { name: "", arguments: "" } });
        const { function: fn, index: _index, ...rest } = part;
        // Unknown fields (for example Gemini's thought signature) are kept and sent back verbatim.
        Object.assign(call, rest, { type: "function", function: call.function });
        if (fn?.name) call.function.name += fn.name;
        if (fn?.arguments) call.function.arguments += fn.arguments;
      }
    }
  }
  const made = calls.filter(Boolean).map((c, i) => ({ ...c, id: c.id || `call_${Date.now()}_${i}` }));
  if (made.length) message.tool_calls = made;
  if (!message.content) message.content = made.length ? null : "";
  yield { type: "final", message, usage };
}

export const costUsd = (provider: Provider, usage: Usage) => (usage.input * provider.priceIn + usage.output * provider.priceOut) / 1_000_000;
