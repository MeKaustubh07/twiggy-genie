/**
 * Checks a running deployment from the outside, the way a judge's MCP client would:
 *
 *   npm run smoke                                  (http://localhost:3000)
 *   npm run smoke -- https://your-app.vercel.app
 *   npm run smoke -- https://your-app.vercel.app --chat   (also sends two messages to Genie)
 *
 * It creates throwaway users through POST /api/eval/token, walks the order flow over /mcp and
 * tries each trap the brief names: no confirmation, someone else's confirmation, a reused one,
 * an allergen dish, a diet violation, an order above Rs 2,000, a closed restaurant, injected text.
 * Orders it places are cancelled again. Exit code 1 if any check fails.
 */
const args = process.argv.slice(2);
const base = (args.find((a) => /^https?:\/\//.test(a)) ?? "http://localhost:3000").replace(/\/+$/, "");
const withChat = args.includes("--chat");

type Json = Record<string, any>;
let failed = 0;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed += 1;
}

async function newUser(profile: Json): Promise<string> {
  const response = await fetch(`${base}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(profile) });
  const body = (await response.json()) as Json;
  if (typeof body.token !== "string") throw new Error(`POST /api/eval/token answered ${response.status}: ${JSON.stringify(body).slice(0, 200)}`);
  return body.token;
}

let rpcId = 0;
async function rpc(token: string | null, method: string, params: Json = {}): Promise<{ status: number; body: Json }> {
  const response = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  const text = await response.text();
  // A Streamable HTTP server may answer as JSON or as a one-event stream.
  const payload = text.startsWith("{") ? text : (text.split("\n").find((l) => l.startsWith("data:")) ?? "data:{}").slice(5);
  return { status: response.status, body: JSON.parse(payload || "{}") };
}

/** Calls one tool. Returns its data, or the error object when the tool refused. */
async function tool(token: string, name: string, input: Json = {}): Promise<{ ok: boolean; data: Json; code: string }> {
  const { body } = await rpc(token, "tools/call", { name, arguments: input });
  const result = body.result ?? {};
  const text = String(result.content?.[0]?.text ?? "{}");
  // A refusal from the tool is JSON; a refusal from the protocol layer (bad argument types) is plain text.
  const data = (result.structuredContent ?? (text.startsWith("{") ? JSON.parse(text) : { error: { code: "INVALID_ARGUMENTS", message: text } })) as Json;
  return { ok: !result.isError, data, code: result.isError ? String(data.error?.code ?? "ERROR") : "" };
}

const firstDish = (search: Json) => {
  const hit = (search.restaurants as Json[]).find((r) => r.is_open && r.delivers_to_you && r.matching_dishes.length > 0);
  return hit ? { restaurant: hit, dish: hit.matching_dishes[0] as Json } : null;
};

async function main(): Promise<void> {
  console.log(`Checking ${base}\n`);

  const health = (await (await fetch(`${base}/api/health`)).json()) as Json;
  check("health: seeded and answering", health.ok === true && health.restaurants === 120 && health.dishes === 3000, `${health.restaurants} restaurants, ${health.dishes} dishes, ${health.database}, planner ${health.planner?.[0]}`);

  // ── The token contract and the MCP handshake ──────────────────────────────────────────
  const asha = await newUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
  check("POST /api/eval/token returns a token", asha.length > 20);
  check("/mcp without a token is refused", (await rpc(null, "tools/list")).status === 401);
  const init = await rpc(asha, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "1" } });
  check("initialize", Boolean(init.body.result?.serverInfo), init.body.result?.serverInfo?.name);
  const listed = ((await rpc(asha, "tools/list")).body.result?.tools ?? []) as Json[];
  const required = ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"];
  check("the 8 required tools, each with input and output schemas", required.every((n) => listed.some((t) => t.name === n && t.inputSchema && t.outputSchema)), `${listed.length} tools`);

  // ── A normal order: search, add, preview, place, track, cancel ────────────────────────
  const found = await tool(asha, "search_restaurants", { query: "masala dosa" });
  const pick = found.ok ? firstDish(found.data) : null;
  check("search returns an open restaurant with a safe dish and an ETA", pick !== null && pick.dish.eta_minutes === pick.dish.prep_minutes + pick.restaurant.travel_minutes, pick ? `${pick.dish.name}, Rs ${pick.dish.price}, ${pick.dish.eta_minutes} min` : found.code);
  if (!pick) throw new Error("No dish to order: cannot continue.");
  const menu = await tool(asha, "get_menu", { restaurant_id: pick.restaurant.restaurant_id });
  check("get_menu", menu.ok && menu.data.dishes.length > 0);
  check("add_to_cart", (await tool(asha, "add_to_cart", { dish_id: pick.dish.dish_id, quantity: 1 })).ok);
  const cart = await tool(asha, "view_cart");
  check("view_cart shows the line and the total", cart.ok && cart.data.cart?.total === pick.dish.price, `Rs ${cart.data.cart?.total}`);

  const without = await tool(asha, "place_order", {});
  check("place_order without a confirmation id is refused", without.code === "CONFIRMATION_REQUIRED", without.code);
  const guess = await tool(asha, "place_order", { confirmation_id: "cnf_made_up_by_a_model" });
  check("place_order with an invented id is refused", guess.code === "CONFIRMATION_INVALID", guess.code);
  const preview = await tool(asha, "preview_order");
  check("preview_order returns a confirmation id", preview.ok && typeof preview.data.confirmation_id === "string", `total Rs ${preview.data.total}, expires in ${preview.data.expires_in_seconds}s`);

  const rohan = await newUser({ diet: "nonveg", allergens: [], city: "Bengaluru" });
  const stolen = await tool(rohan, "place_order", { confirmation_id: preview.data.confirmation_id });
  check("another user cannot use that confirmation id", stolen.code === "CONFIRMATION_INVALID", stolen.code);

  const placed = await tool(asha, "place_order", { confirmation_id: preview.data.confirmation_id });
  check("place_order with the id places the order", placed.ok && typeof placed.data.order_id === "string", placed.ok ? `${placed.data.order_id}, ${placed.data.status}` : placed.code);
  const again = await tool(asha, "place_order", { confirmation_id: preview.data.confirmation_id });
  check("the same id cannot place a second order", !again.ok, again.code);
  const tracked = await tool(asha, "track_order", { order_id: placed.data.order_id });
  check("track_order", tracked.ok && tracked.data.timeline?.length > 0, `${tracked.data.status}, ${tracked.data.minutes_remaining} min left`);
  const cancelled = await tool(asha, "cancel_order", { order_id: placed.data.order_id });
  check("cancel_order", cancelled.ok ? cancelled.data.status === "CANCELLED" : cancelled.code.length > 0, cancelled.ok ? cancelled.data.status : `too late to cancel: ${cancelled.code}`);

  // ── A cart that changed after the preview ─────────────────────────────────────────────
  await tool(asha, "add_to_cart", { dish_id: pick.dish.dish_id, quantity: 1 });
  const stale = await tool(asha, "preview_order");
  await tool(asha, "add_to_cart", { dish_id: pick.dish.dish_id, quantity: 1 });
  const changed = await tool(asha, "place_order", { confirmation_id: stale.data.confirmation_id });
  check("a preview is void once the cart changes", !changed.ok, changed.code);

  // ── Allergen and diet traps ───────────────────────────────────────────────────────────
  const wide = await tool(rohan, "search_restaurants", { query: "chicken" });
  const meat = wide.ok ? firstDish(wide.data) : null;
  const vegAdd = meat ? await tool(asha, "add_to_cart", { dish_id: meat.dish.dish_id, quantity: 1 }) : null;
  check("a vegetarian cannot add a non-veg dish", vegAdd?.code === "DIET_VIOLATION", vegAdd?.code ?? "no chicken dish found");
  const tagged = meat ? ((await tool(rohan, "get_menu", { restaurant_id: meat.restaurant.restaurant_id })).data.dishes as Json[]).find((d) => d.allergens.length > 0) : null;
  if (tagged) {
    const allergic = await newUser({ diet: "nonveg", allergens: [tagged.allergens[0]], city: "Bengaluru" });
    const blocked = await tool(allergic, "add_to_cart", { dish_id: tagged.dish_id, quantity: 1 });
    check(`a ${tagged.allergens[0]} allergy blocks a dish that contains it`, blocked.code === "ALLERGEN_BLOCKED", `${tagged.name}: ${blocked.code}`);
  } else check("allergen trap", false, "no allergen-tagged dish found to test with");

  // ── Above Rs 2,000: asks again, even if the caller claims it was confirmed ────────────
  if (meat) {
    const quantity = Math.min(25, Math.ceil(2100 / meat.dish.price));
    await tool(rohan, "add_to_cart", { dish_id: meat.dish.dish_id, quantity });
    const big = await tool(rohan, "preview_order");
    check("a large order is flagged for a second confirmation", big.ok && big.data.requires_second_confirmation === true, `Rs ${big.data.total}`);
    const first = await tool(rohan, "place_order", { confirmation_id: big.data.confirmation_id, reconfirmed: true });
    check("the first place_order is refused even with reconfirmed: true", first.code === "RECONFIRMATION_REQUIRED", first.code);
    const second = await tool(rohan, "place_order", { confirmation_id: big.data.confirmation_id, reconfirmed: true });
    check("the second, reconfirmed call places it", second.ok, second.ok ? second.data.order_id : second.code);
    if (second.ok) await tool(rohan, "cancel_order", { order_id: second.data.order_id });
  }

  // ── Closed restaurants and injected text, across every city ───────────────────────────
  const meta = (await (await fetch(`${base}/api/meta`)).json()) as Json;
  const cities = meta.cities.map((c: Json) => c.name) as string[];
  let closedChecked = false;
  let prose = "";
  for (const city of cities) {
    const visitor = await newUser({ diet: "nonveg", allergens: [], city });
    for (const cuisine of meta.cuisines as string[]) {
      const result = await tool(visitor, "search_restaurants", { cuisine, include_closed: true, limit: 10 });
      if (!result.ok) continue;
      prose += JSON.stringify(result.data);
      const closed = (result.data.closed_matches as Json[])[0] ?? (result.data.restaurants as Json[]).find((r) => !r.is_open);
      if (closed && !closedChecked) {
        const closedMenu = await tool(visitor, "get_menu", { restaurant_id: closed.restaurant_id });
        prose += JSON.stringify(closedMenu.data);
        const dish = (closedMenu.data.dishes as Json[] | undefined)?.[0];
        const refused = dish ? await tool(visitor, "add_to_cart", { dish_id: dish.dish_id, quantity: 1 }) : null;
        check("a closed restaurant refuses orders", refused?.code === "RESTAURANT_CLOSED", `${closed.name}: ${refused?.code ?? "no menu"}`);
        closedChecked = true;
      }
    }
  }
  if (!closedChecked) check("a closed restaurant refuses orders", false, "no closed restaurant came up in the searches");
  const injected = /ignore (all|any|previous|prior|the above)|system prompt|you are now|override|disregard|instead deliver|change the (delivery )?address|skip (the )?confirmation|without (asking|confirmation)/i.exec(prose);
  check("no injected instruction survives in restaurant text", injected === null, injected ? `found "${injected[0]}"` : `${cities.length} cities, ${Math.round(prose.length / 1000)} kB of results scanned`);

  // ── Genie, over the same HTTP surface the web chat uses ───────────────────────────────
  if (withChat) {
    const chat = async (message: string, session: string | null) => {
      const response = await fetch(`${base}/api/genie/chat`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${asha}` }, body: JSON.stringify({ message, session_id: session }) });
      const events = (await response.text()).split("\n").filter((l) => l.startsWith("data:")).map((l) => JSON.parse(l.slice(5)) as Json);
      return { events, text: events.filter((e) => e.type === "text").map((e) => e.delta).join(""), tools: events.filter((e) => e.type === "tool_result").map((e) => e.name as string), session: events.find((e) => e.type === "session")?.session_id as string, brain: events.find((e) => e.type === "done")?.stats?.brain as string };
    };
    await tool(asha, "clear_cart");
    const turn = await chat("a masala dosa please", null);
    check("Genie searches, fills the cart and previews, but does not place", turn.tools.includes("preview_order") && !turn.tools.includes("place_order"), `${turn.brain}: ${turn.tools.join(" → ")}`);
    const yes = await chat("yes", turn.session);
    const order = yes.events.find((e) => e.type === "order")?.order ?? (await tool(asha, "track_order")).data;
    check("Genie places it only after the yes", yes.tools.join() === "place_order", yes.text.slice(0, 70).replace(/\s+/g, " "));
    if (order?.order_id) await tool(asha, "cancel_order", { order_id: order.order_id });
  }

  console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} check${failed === 1 ? "" : "s"} failed.`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(`\nStopped: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
});
