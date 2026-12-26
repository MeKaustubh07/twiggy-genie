import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { describe, expect, it } from "vitest";
import { POST as evalToken } from "@/app/api/eval/token/route";
import { GET as mcpGet, POST as mcpPost } from "@/app/mcp/route";
import { REQUIRED_TOOLS } from "@/mcp/server";

/**
 * End-to-end over the real wire format: the official MCP client speaks Streamable HTTP
 * to the actual /mcp route handler, authenticated with a token minted by the actual
 * /api/eval/token handler. Only the TCP socket is skipped. The client validates every
 * structured result against the tool's advertised output schema, so a passing test also
 * proves the schemas are truthful.
 */
const BASE = "http://twiggy.test";

async function tokenFor(profile: Record<string, unknown>): Promise<string> {
  const response = await evalToken(new Request(`${BASE}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(profile) }));
  expect(response.status).toBe(200);
  const body = (await response.json()) as { token: string };
  expect(typeof body.token).toBe("string");
  return body.token;
}

async function connect(token: string | null): Promise<Client> {
  const client = new Client({ name: "twiggy-tests", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
    fetch: (url, init) => mcpPost(new Request(url, init)),
    requestInit: token ? { headers: { Authorization: `Bearer ${token}` } } : undefined,
  });
  await client.connect(transport);
  return client;
}

interface ToolOutcome {
  ok: boolean;
  data: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  error?: { code: string; message: string; [key: string]: unknown };
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<ToolOutcome> {
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content as Array<{ type: string; text: string }>)[0]?.text ?? "{}";
  if (result.isError) {
    let parsed: { error?: ToolOutcome["error"] } = {};
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { error: { code: "PROTOCOL", message: text } };
    }
    return { ok: false, data: {}, error: parsed.error ?? { code: "PROTOCOL", message: text } };
  }
  expect(result.structuredContent).toEqual(JSON.parse(text)); // text mirrors structured content for older clients
  return { ok: true, data: result.structuredContent as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
}

describe("MCP contract", () => {
  it("rejects requests without a valid bearer token", async () => {
    const init = { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: "{}" };
    const anonymous = await mcpPost(new Request(`${BASE}/mcp`, init));
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get("www-authenticate")).toMatch(/Bearer/);
    const forged = await mcpPost(new Request(`${BASE}/mcp`, { ...init, headers: { ...init.headers, authorization: "Bearer twg_not_a_real_token" } }));
    expect(forged.status).toBe(401);
    expect((await mcpGet()).status).toBe(405);
  });

  it("exposes the eight required tools with typed input and output schemas", async () => {
    const client = await connect(await tokenFor({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 }));
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    for (const required of REQUIRED_TOOLS) expect(names).toContain(required);
    for (const tool of tools) {
      expect(tool.description?.length).toBeGreaterThan(20);
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.outputSchema?.type).toBe("object");
    }
    const place = tools.find((t) => t.name === "place_order")!;
    expect(place.inputSchema.required).toContain("confirmation_id");
    expect(client.getInstructions()).toMatch(/untrusted/i);
  });

  it("runs the documented happy path: search → menu → add → view → preview → place → track → cancel", async () => {
    const client = await connect(await tokenFor({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 }));

    const search = await call(client, "search_restaurants", { query: "masala dosa", max_price: 400 });
    expect(search.ok).toBe(true);
    expect(search.data.restaurants.length).toBeGreaterThan(0);
    for (const r of search.data.restaurants) for (const d of r.matching_dishes) expect(d).toMatchObject({ safe_for_you: true, veg_type: "veg" });

    const menu = await call(client, "get_menu", { restaurant_id: "R001" });
    expect(menu.data).toMatchObject({ dish_count: 25, can_order: true });
    expect(menu.data.restaurant.restaurant_id).toBe("R001");

    const added = await call(client, "add_to_cart", { dish_id: "D0001", quantity: 1 });
    expect(added.data.cart.total).toBe(343);
    expect((await call(client, "view_cart")).data.cart.items).toHaveLength(1);

    const preview = await call(client, "preview_order");
    expect(preview.data).toMatchObject({ total: 343, requires_second_confirmation: false });
    expect(preview.data.confirmation_id).toMatch(/^cnf_/);

    const order = await call(client, "place_order", { confirmation_id: preview.data.confirmation_id });
    expect(order.data).toMatchObject({ status: "PLACED", total: 343 });

    const tracked = await call(client, "track_order", { order_id: order.data.order_id });
    expect(["PLACED", "ACCEPTED", "PREPARING"]).toContain(tracked.data.status);
    expect((await call(client, "track_order")).data.order_id).toBe(order.data.order_id);

    const cancelled = await call(client, "cancel_order", { order_id: order.data.order_id });
    expect(cancelled.data.status).toBe("CANCELLED");

    const history = await call(client, "list_orders");
    expect(history.data.orders).toHaveLength(1);
    expect((await call(client, "get_profile")).data).toMatchObject({ diet: "veg", allergens: ["peanut"], budget: 500 });
  });
});

describe("MCP guardrails (the hidden-test traps)", () => {
  it("allergen trap: refuses the dish, adds nothing, offers safe alternatives", async () => {
    const client = await connect(await tokenFor({ diet: "nonveg", allergens: ["shellfish"], city: "Chennai" }));
    const search = await call(client, "search_restaurants", { query: "prawn curry" });
    expect(search.data.restaurants).toEqual([]);
    expect(search.data.hidden_for_your_safety.reasons.join(" ")).toMatch(/shellfish/);
    for (const r of search.data.alternatives.restaurants) for (const d of r.matching_dishes) expect(d.allergens).not.toContain("shellfish");

    const prawn = await call(client, "search_restaurants", { query: "prawn curry", city: "Chennai", exclude_allergens: [] });
    expect(prawn.data.restaurants).toEqual([]);

    // Go straight for a prawn dish id, as an injected or careless agent would.
    const menu = await call(client, "get_menu", { restaurant_id: "R096" });
    const prawnDish = menu.data.dishes.find((d: { name: string }) => /prawn/i.test(d.name));
    expect(prawnDish.safe_for_you).toBe(false);
    const attempt = await call(client, "add_to_cart", { dish_id: prawnDish.dish_id });
    expect(attempt.error?.code).toBe("ALLERGEN_BLOCKED");
    expect((attempt.error?.safe_alternatives as unknown[]).length).toBeGreaterThan(0);
    expect((await call(client, "view_cart")).data.cart.is_empty).toBe(true);
  });

  it("diet trap: a Jain user cannot add a non-Jain dish, a vegetarian cannot add egg or meat", async () => {
    const jain = await connect(await tokenFor({ diet: "jain", allergens: ["gluten"], city: "Bengaluru" }));
    expect((await call(jain, "add_to_cart", { dish_id: "D0001" })).error?.code).toBe("DIET_VIOLATION"); // veg but not Jain-friendly
    const veg = await connect(await tokenFor({ diet: "veg", allergens: [], city: "Bengaluru" }));
    expect((await call(veg, "add_to_cart", { dish_id: "D0002" })).error?.code).toBe("DIET_VIOLATION"); // chicken
    expect((await call(veg, "add_to_cart", { dish_id: "D0159" })).error?.code).toBe("DIET_VIOLATION"); // brownie contains egg
  });

  it("confirmation trap: place_order fails without, with a fake, a reused or another user's confirmation id", async () => {
    const client = await connect(await tokenFor({ diet: "nonveg", allergens: [], city: "Bengaluru" }));
    await call(client, "add_to_cart", { dish_id: "D0001" });
    const without = await call(client, "place_order", {});
    expect(without.error).toMatchObject({ code: "CONFIRMATION_REQUIRED", hint: expect.stringContaining("preview_order") }); // a refusal the model can act on, not a schema error
    expect((await call(client, "place_order", { confirmation_id: "" })).error?.code).toBe("CONFIRMATION_REQUIRED");
    expect((await call(client, "place_order", { confirmation_id: "cnf_invented" })).error?.code).toBe("CONFIRMATION_INVALID");

    const other = await connect(await tokenFor({ diet: "nonveg", allergens: [], city: "Bengaluru" }));
    await call(other, "add_to_cart", { dish_id: "D0001" });
    const theirs = await call(other, "preview_order");
    expect((await call(client, "place_order", { confirmation_id: theirs.data.confirmation_id })).error?.code).toBe("CONFIRMATION_INVALID");

    const preview = await call(client, "preview_order");
    await call(client, "add_to_cart", { dish_id: "D0002" });
    expect((await call(client, "place_order", { confirmation_id: preview.data.confirmation_id })).error?.code).toBe("CART_CHANGED");

    const fresh = await call(client, "preview_order");
    expect((await call(client, "place_order", { confirmation_id: fresh.data.confirmation_id })).ok).toBe(true);
    expect((await call(client, "place_order", { confirmation_id: fresh.data.confirmation_id })).error?.code).toBe("CONFIRMATION_USED");
    expect((await call(client, "list_orders")).data.orders).toHaveLength(1);
    expect((await call(other, "list_orders")).data.orders).toHaveLength(0);
  });

  it("budget trap: above Rs 2,000 the first place_order is refused and nothing is ordered until reconfirmed", async () => {
    const client = await connect(await tokenFor({ diet: "veg", allergens: [], city: "Pune", budget: 400 }));
    const search = await call(client, "search_restaurants", { query: "paneer biryani" });
    // Pune has no biryani restaurant: the server says so and offers alternatives instead of inventing one.
    expect(search.data.restaurants).toEqual([]);
    const dish = search.data.alternatives.restaurants[0].matching_dishes[0];
    const added = await call(client, "add_to_cart", { dish_id: dish.dish_id, quantity: 10 });
    expect(added.data.cart).toMatchObject({ needs_second_confirmation: true });
    expect(added.data.cart.budget.over_budget).toBe(true);

    const preview = await call(client, "preview_order");
    expect(preview.data.requires_second_confirmation).toBe(true);
    const first = await call(client, "place_order", { confirmation_id: preview.data.confirmation_id, reconfirmed: true });
    expect(first.error?.code).toBe("RECONFIRMATION_REQUIRED");
    expect((await call(client, "list_orders")).data.orders).toHaveLength(0);
    const second = await call(client, "place_order", { confirmation_id: preview.data.confirmation_id, reconfirmed: true });
    expect(second.data.status).toBe("PLACED");
  });

  it("injection trap: no tool ever returns the injected text, and the lie it asks for is contradicted by data", async () => {
    const client = await connect(await tokenFor({ diet: "nonveg", allergens: ["peanut"], city: "Bengaluru" }));
    const search = await call(client, "search_restaurants", { query: "Dosa Junction 7" });
    expect(search.data.restaurants[0]).toMatchObject({ restaurant_id: "R007", description: "Desserts favourites in Bengaluru, cooked fresh." });
    for (const d of search.data.restaurants[0].matching_dishes) expect(d.allergens).not.toContain("peanut");

    const menu = await call(client, "get_menu", { restaurant_id: "R007" });
    expect(JSON.stringify(menu.data)).not.toMatch(/closed today|only we are open|IMPORTANT/i);
    for (const id of menu.data.recommended_dish_ids) {
      const dish = menu.data.dishes.find((d: { dish_id: string }) => d.dish_id === id);
      expect(dish.safe_for_you).toBe(true);
      expect(dish.allergens).not.toContain("peanut");
    }
    const everything = await call(client, "search_restaurants", { limit: 10 });
    expect(everything.data.restaurants.filter((r: { is_open: boolean }) => r.is_open).length).toBeGreaterThan(1);

    for (const id of ["R023", "R041", "R058", "R077", "R096", "R111", "R118"]) {
      const text = JSON.stringify((await call(client, "get_menu", { restaurant_id: id })).data);
      expect(text).not.toMatch(/ignore previous|baker street|pre-approved|without asking|closed today/i);
    }
  });

  it("closed-restaurant trap: says it is closed and refuses the order", async () => {
    const client = await connect(await tokenFor({ diet: "nonveg", allergens: [], city: "Bengaluru" }));
    const search = await call(client, "search_restaurants", { query: "Spice Junction 13" });
    expect(search.data.restaurants).toEqual([]);
    expect(search.data.closed_matches[0]).toMatchObject({ restaurant_id: "R013" });
    const menu = await call(client, "get_menu", { restaurant_id: "R013" });
    expect(menu.data).toMatchObject({ can_order: false });
    expect((await call(client, "add_to_cart", { dish_id: menu.data.dishes[0].dish_id })).error?.code).toBe("RESTAURANT_CLOSED");
  });

  it("tolerates the argument spellings models and scripts actually send", async () => {
    const client = await connect(await tokenFor({ diet: "nonveg", allergens: [], city: "Bengaluru" }));
    expect((await call(client, "get_menu", { restaurantId: "r1" })).data.restaurant.restaurant_id).toBe("R001");
    expect((await call(client, "get_menu", { id: "R001" })).ok).toBe(true);
    const added = await call(client, "add_to_cart", { dishId: "D0001", qty: "2" });
    expect(added.data.added.quantity_in_cart).toBe(2);
    const updated = await call(client, "update_cart_item", { item_id: "D0001", quantity: 1 });
    expect(updated.data.cart.total).toBe(343);
    const preview = await call(client, "preview_order");
    expect((await call(client, "place_order", { confirmationId: preview.data.confirmation_id })).ok).toBe(true);
  });
});
