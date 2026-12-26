import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createTwiggyMcpServer } from "@/mcp/server";

export interface ToolError {
  code: string;
  message: string;
  [detail: string]: unknown;
}

export interface ToolOutcome {
  ok: boolean;
  data: Record<string, unknown>;
  error: ToolError | null;
  ms: number;
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface Toolbox {
  definitions: ToolDefinition[];
  calls: number;
  call(name: string, args?: Record<string, unknown>): Promise<ToolOutcome>;
  close(): Promise<void>;
}

/**
 * Genie has no private back door into the commerce API. It connects to the very same MCP
 * server that Claude Desktop or Cursor talk to, over an in-memory transport instead of
 * HTTP, bound to the signed-in user. Anything Genie can do, any MCP client can do.
 */
export async function openToolbox(userId: string): Promise<Toolbox> {
  const server = createTwiggyMcpServer(userId);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "genie", version: "1.0.0" });
  await client.connect(clientSide);
  const listed = await client.listTools();

  const box: Toolbox = {
    definitions: listed.tools.map((t) => ({ name: t.name, description: t.description ?? "", inputSchema: t.inputSchema as Record<string, unknown> })),
    calls: 0,
    async call(name, args = {}) {
      const started = Date.now();
      box.calls += 1;
      try {
        const result = await client.callTool({ name, arguments: args });
        const ms = Date.now() - started;
        if (result.isError) {
          const text = (result.content as Array<{ type: string; text?: string }>).find((c) => c.type === "text")?.text ?? "";
          return { ok: false, data: {}, error: parseError(text), ms };
        }
        return { ok: true, data: (result.structuredContent ?? {}) as Record<string, unknown>, error: null, ms };
      } catch (error) {
        return { ok: false, data: {}, error: { code: "VALIDATION", message: error instanceof Error ? error.message : "The tool call was rejected." }, ms: Date.now() - started };
      }
    },
    async close() {
      await client.close().catch(() => undefined);
      await server.close().catch(() => undefined);
    },
  };
  return box;
}

function parseError(text: string): ToolError {
  try {
    const parsed = JSON.parse(text) as { error?: ToolError };
    if (parsed.error?.code) return parsed.error;
  } catch {
    /* not JSON: an SDK-level validation message */
  }
  return { code: "VALIDATION", message: text.slice(0, 400) || "The tool call failed." };
}

type Json = Record<string, unknown>;
const pick = (o: Json, keys: string[]): Json => Object.fromEntries(keys.filter((k) => o[k] !== undefined && o[k] !== null).map((k) => [k, o[k]]));

const DISH_KEYS = ["dish_id", "name", "price", "veg_type", "spice_level", "eta_minutes", "rating", "safe_for_you", "blocked_reason"];
const slimDish = (d: Json) => pick(d, DISH_KEYS);
// Restaurant-written prose (the description) is dropped here: the planner never reads it, so there is nothing in it to obey.
const slimHit = (r: Json) => ({
  ...pick(r, ["restaurant_id", "name", "cuisine", "rating", "is_open", "eta_minutes", "delivers_to_you", "matching_dish_count"]),
  dishes: ((r.matching_dishes as Json[]) ?? []).slice(0, 4).map(slimDish),
});

/** What the planner model is shown of a tool result: the facts it needs, minus prose and minus the confirmation id. */
export function modelView(name: string, outcome: ToolOutcome): Json {
  if (!outcome.ok) return { error: outcome.error };
  const d = outcome.data;
  switch (name) {
    case "search_restaurants": {
      const alternatives = d.alternatives as { why: string; restaurants: Json[] } | null;
      return {
        ...pick(d, ["city", "total_matches", "closed_matches", "did_you_mean", "hidden_for_your_safety", "unmatched_terms", "notes"]),
        restaurants: (d.restaurants as Json[]).map(slimHit),
        alternatives: alternatives ? { why: alternatives.why, restaurants: alternatives.restaurants.slice(0, 3).map(slimHit) } : null,
      };
    }
    case "get_menu":
      return {
        restaurant: pick(d.restaurant as Json, ["restaurant_id", "name", "cuisine", "rating", "is_open"]),
        ...pick(d, ["can_order", "cannot_order_reason", "recommended_dish_ids", "notes"]),
        dishes: (d.dishes as Json[]).slice(0, 25).map(slimDish),
      };
    case "preview_order":
      return { ...pick(d, ["restaurant", "total", "eta_minutes", "delivery_address", "budget", "requires_second_confirmation", "summary"]), confirmation: "Held by Genie. The order is placed by code only after the user replies yes." };
    default:
      return d;
  }
}
