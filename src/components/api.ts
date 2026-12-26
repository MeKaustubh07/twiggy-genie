import type { CartView } from "@/commerce/cart";
import type { OrderView } from "@/commerce/orders";
import type { GenieEvent, PreviewCard, TraceEntry, TurnStats } from "@/genie/types";

export type { CartView, OrderView, GenieEvent, PreviewCard, TraceEntry, TurnStats };

export interface Profile {
  name: string;
  diet: string;
  allergens: string[];
  unverifiable_allergens: string[];
  city: string | null;
  area: string | null;
  address_line: string | null;
  budget: number | null;
}

export interface Meta {
  cities: Array<{ name: string; areas: string[] }>;
  diets: string[];
  allergens: string[];
  cuisines: string[];
  high_value_threshold: number;
}

export interface UiMessage {
  role: "user" | "assistant" | "note";
  content: string;
  trace?: TraceEntry[];
  preview?: PreviewCard;
  options?: string[];
  stats?: TurnStats;
  streaming?: boolean;
}

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const response = await fetch(path, {
    ...rest,
    credentials: "same-origin",
    headers: { ...(json !== undefined ? { "content-type": "application/json" } : {}), ...(rest.headers ?? {}) },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.error?.message ?? `Request failed (${response.status})`);
  return body as T;
}

/** POSTs one chat message and feeds each Server-Sent Event to `onEvent` as it arrives. */
export async function chatStream(body: { message: string; session_id: string | null }, onEvent: (event: GenieEvent) => void): Promise<void> {
  const response = await fetch("/api/genie/chat", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!response.ok || !response.body) {
    const failure = await response.json().catch(() => ({}));
    throw new Error(failure?.error?.message ?? `Genie is unavailable (${response.status})`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let cut: number;
    while ((cut = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      const data = block.split("\n").find((line) => line.startsWith("data:"));
      if (!data) continue;
      try {
        onEvent(JSON.parse(data.slice(5)) as GenieEvent);
      } catch {
        /* ignore a malformed frame */
      }
    }
  }
}

export const rupees = (n: number | null | undefined) => `₹${Number(n ?? 0).toLocaleString("en-IN")}`;

/** Lets the cart and tracker panels speak into the chat without sharing state. */
export const bus = {
  say: (text: string) => window.dispatchEvent(new CustomEvent("twiggy:say", { detail: text })),
  note: (text: string) => window.dispatchEvent(new CustomEvent("twiggy:note", { detail: text })),
  on(name: "twiggy:say" | "twiggy:note", handler: (text: string) => void): () => void {
    const listener = (event: Event) => handler((event as CustomEvent<string>).detail);
    window.addEventListener(name, listener);
    return () => window.removeEventListener(name, listener);
  },
};

export const STATUS_LABEL: Record<string, string> = { PLACED: "Placed", ACCEPTED: "Accepted", PREPARING: "Preparing", OUT_FOR_DELIVERY: "Out for delivery", DELIVERED: "Delivered", CANCELLED: "Cancelled" };

/** Ready-to-paste client configurations for the MCP endpoint. Shown on the landing page and in Settings. */
export function mcpSnippets(origin: string, token: string): Array<{ key: string; label: string; title: string; code: string }> {
  const url = `${origin}/mcp`;
  const bearer = `Authorization: Bearer ${token}`;
  return [
    { key: "cursor", label: "Cursor / VS Code", title: "mcp.json", code: JSON.stringify({ mcpServers: { twiggy: { url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2) },
    { key: "claude", label: "Claude Desktop", title: "claude_desktop_config.json, through mcp-remote", code: JSON.stringify({ mcpServers: { twiggy: { command: "npx", args: ["-y", "mcp-remote", url, "--header", bearer] } } }, null, 2) },
    { key: "inspector", label: "MCP Inspector", title: "Terminal", code: `npx @modelcontextprotocol/inspector\n# Transport: Streamable HTTP   URL: ${url}\n# Header:  ${bearer}` },
    { key: "curl", label: "Test token", title: "A fresh test user with any profile, no login needed", code: `curl -s -X POST ${origin}/api/eval/token \\\n  -H 'content-type: application/json' \\\n  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'` },
  ];
}
