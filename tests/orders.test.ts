import { describe, expect, it } from "vitest";
import { addToCart, clearCart, getCartView, setCartQuantity } from "@/commerce/cart";
import { cancelOrder, getOrder, listOrders, placeOrder, previewOrder } from "@/commerce/orders";
import { updateProfile } from "@/auth/users";
import { config } from "@/lib/config";
import { appError, makeUser, minutes } from "./helpers";

// Dataset facts used below:
//   D0001 Mysore Masala Dosa   R001 Bengaluru  veg     no allergens  Rs 343  prep 10
//   D0002 Chettinad Chicken    R001 Bengaluru  nonveg  no allergens  Rs 286
//   D0156 Peanut Chikki        R007 Bengaluru  veg     peanut
//   D0153 Fruit Custard        R007 Bengaluru  veg     dairy         Rs 148
//   R013 is closed (Bengaluru); R002 is in Mumbai.

describe("cart guardrails", () => {
  it("adds a safe dish and totals are the plain sum of dish prices", async () => {
    const user = await makeUser({ diet: "veg" });
    const result = await addToCart(user, "D0001", 2);
    expect(result.cart).toMatchObject({ subtotal: 686, delivery_fee: 0, total: 686, item_count: 2 });
    expect(result.cart.eta_minutes).toBe(result.cart.prep_minutes! + result.cart.travel_minutes!);
  });

  it("never adds a dish that breaks the diet, and offers safe alternatives", async () => {
    const user = await makeUser({ diet: "veg" });
    const error = await appError(() => addToCart(user, "D0002"));
    expect(error.code).toBe("DIET_VIOLATION");
    expect((error.details.safe_alternatives as unknown[]).length).toBeGreaterThan(0);
    expect((await getCartView(user)).is_empty).toBe(true);
  });

  it("never adds a dish containing the user's allergen", async () => {
    const user = await makeUser({ diet: "veg", allergens: ["peanut"] });
    const error = await appError(() => addToCart(user, "D0156"));
    expect(error.code).toBe("ALLERGEN_BLOCKED");
    expect(error.details.blocked_allergens).toEqual(["peanut"]);
    for (const alt of error.details.safe_alternatives as Array<{ allergens: string[]; safe_for_you: boolean }>) {
      expect(alt.allergens).not.toContain("peanut");
      expect(alt.safe_for_you).toBe(true);
    }
    expect((await getCartView(user)).is_empty).toBe(true);
  });

  it("refuses closed restaurants and restaurants in another city", async () => {
    const user = await makeUser();
    const closedDish = "D0301"; // first dish of R013 (closed)
    expect((await appError(() => addToCart(user, closedDish))).code).toBe("RESTAURANT_CLOSED");
    const mumbaiDish = "D0026"; // first dish of R002 (Mumbai)
    expect((await appError(() => addToCart(user, mumbaiDish))).code).toBe("OUT_OF_DELIVERY_AREA");
  });

  it("keeps one restaurant per cart unless told to replace", async () => {
    const user = await makeUser();
    await addToCart(user, "D0001");
    expect((await appError(() => addToCart(user, "D0153"))).code).toBe("CART_RESTAURANT_MISMATCH");
    const replaced = await addToCart(user, "D0153", 1, { replaceCart: true });
    expect(replaced.replaced_previous_cart).toBe(true);
    expect(replaced.cart.items.map((i) => i.dish_id)).toEqual(["D0153"]);
  });

  it("supports multi-turn edits: change quantity, remove, clear", async () => {
    const user = await makeUser();
    await addToCart(user, "D0001");
    expect((await setCartQuantity(user, "D0001", 2)).total).toBe(686);
    expect((await setCartQuantity(user, "d1", 0)).is_empty).toBe(true);
    expect((await appError(() => setCartQuantity(user, "D0001", 3))).code).toBe("NOT_FOUND");
    await addToCart(user, "D0002");
    expect((await clearCart(user)).is_empty).toBe(true);
  });

  it("validates quantity at the boundary", async () => {
    const user = await makeUser();
    expect((await appError(() => addToCart(user, "D0001", 0))).code).toBe("VALIDATION");
    expect((await appError(() => addToCart(user, "D0001", 1.5))).code).toBe("VALIDATION");
    expect((await appError(() => addToCart(user, "D0001", 500))).code).toBe("QUANTITY_LIMIT");
    expect((await appError(() => addToCart(user, "D9999"))).code).toBe("NOT_FOUND");
  });
});

describe("confirmation flow", () => {
  it("place_order never works without a confirmation id from preview_order", async () => {
    const user = await makeUser();
    await addToCart(user, "D0001");
    expect((await appError(() => placeOrder(user, undefined))).code).toBe("CONFIRMATION_REQUIRED");
    expect((await appError(() => placeOrder(user, ""))).code).toBe("CONFIRMATION_REQUIRED");
    expect((await appError(() => placeOrder(user, "cnf_made_up_by_a_model"))).code).toBe("CONFIRMATION_INVALID");
    expect(await listOrders(user.userId)).toEqual([]);
  });

  it("places the previewed cart exactly once", async () => {
    const user = await makeUser();
    await addToCart(user, "D0001");
    const preview = await previewOrder(user);
    expect(preview).toMatchObject({ total: 343, requires_second_confirmation: false });
    const order = await placeOrder(user, preview.confirmation_id);
    expect(order).toMatchObject({ status: "PLACED", total: 343, can_cancel: true });
    expect((await getCartView(user)).is_empty).toBe(true);

    const replay = await appError(() => placeOrder(user, preview.confirmation_id));
    expect(replay.code).toBe("CONFIRMATION_USED");
    expect(replay.details.order_id).toBe(order.order_id);
    expect(await listOrders(user.userId)).toHaveLength(1);
  });

  it("rejects an expired confirmation", async () => {
    const user = await makeUser();
    await addToCart(user, "D0001");
    const t0 = new Date();
    const preview = await previewOrder(user, {}, t0);
    const later = new Date(t0.getTime() + (config.confirmationTtlSeconds + 1) * 1000);
    expect((await appError(() => placeOrder(user, preview.confirmation_id, {}, later))).code).toBe("CONFIRMATION_EXPIRED");
  });

  it("rejects a confirmation once the cart differs from what was previewed", async () => {
    const user = await makeUser();
    await addToCart(user, "D0001");
    const preview = await previewOrder(user);
    await setCartQuantity(user, "D0001", 3);
    expect((await appError(() => placeOrder(user, preview.confirmation_id))).code).toBe("CART_CHANGED");
  });

  it("rejects a confirmation if the delivery address changed after the preview", async () => {
    const user = await makeUser({ city: "Bengaluru" });
    await addToCart(user, "D0001");
    const preview = await previewOrder(user);
    const moved = await updateProfile(user.userId, { city: "Bengaluru", area: "Koramangala", address_line: "221B Baker Street" });
    expect((await appError(() => placeOrder(moved, preview.confirmation_id))).code).toBe("CART_CHANGED");
  });

  it("one user's confirmation id is useless to another user", async () => {
    const alice = await makeUser();
    const mallory = await makeUser();
    await addToCart(alice, "D0001");
    await addToCart(mallory, "D0001");
    const preview = await previewOrder(alice);
    expect((await appError(() => placeOrder(mallory, preview.confirmation_id))).code).toBe("CONFIRMATION_INVALID");
  });

  it("two concurrent place_order calls create exactly one order", async () => {
    const user = await makeUser();
    await addToCart(user, "D0001");
    const preview = await previewOrder(user);
    const results = await Promise.allSettled([placeOrder(user, preview.confirmation_id), placeOrder(user, preview.confirmation_id)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await listOrders(user.userId)).toHaveLength(1);
  });

  it("re-checks safety at preview: a dish added before an allergy was declared cannot be ordered", async () => {
    const user = await makeUser({ diet: "veg" });
    await addToCart(user, "D0156"); // Peanut Chikki, fine for now
    const allergic = await updateProfile(user.userId, { allergens: ["peanut"] });
    expect((await appError(() => previewOrder(allergic))).code).toBe("ALLERGEN_BLOCKED");
  });

  it("refuses to preview an empty cart", async () => {
    expect((await appError(async () => previewOrder(await makeUser()))).code).toBe("CART_EMPTY");
  });
});

describe("asks again above Rs 2,000 and above budget", () => {
  it("refuses the first place_order, and a blind retry, then accepts an explicit reconfirmation", async () => {
    const user = await makeUser();
    await addToCart(user, "D0001", 7); // 7 x 343 = 2,401
    const preview = await previewOrder(user);
    expect(preview).toMatchObject({ total: 2401, requires_second_confirmation: true });

    // Even a caller that sets the flag on its very first attempt is challenged once.
    const first = await appError(() => placeOrder(user, preview.confirmation_id, { reconfirmed: true }));
    expect(first.code).toBe("RECONFIRMATION_REQUIRED");
    const blindRetry = await appError(() => placeOrder(user, preview.confirmation_id));
    expect(blindRetry.code).toBe("RECONFIRMATION_REQUIRED");
    expect(await listOrders(user.userId)).toEqual([]);

    const order = await placeOrder(user, preview.confirmation_id, { reconfirmed: true });
    expect(order).toMatchObject({ status: "PLACED", total: 2401 });
  });

  it("treats the profile budget and a per-order cap the same way", async () => {
    const user = await makeUser({ budget: 300 });
    await addToCart(user, "D0001"); // 343 > 300
    const overProfile = await previewOrder(user);
    expect(overProfile.requires_second_confirmation).toBe(true);
    expect(overProfile.second_confirmation_reasons.join(" ")).toMatch(/budget/);

    const roomy = await makeUser({ budget: 1000 });
    await addToCart(roomy, "D0001");
    expect((await previewOrder(roomy)).requires_second_confirmation).toBe(false);
    expect((await previewOrder(roomy, { maxTotal: 300 })).requires_second_confirmation).toBe(true);
  });
});

describe("order lifecycle simulator", () => {
  it("walks PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED on the clock", async () => {
    const user = await makeUser();
    await addToCart(user, "D0001");
    const t0 = new Date();
    const order = await placeOrder(user, (await previewOrder(user, {}, t0)).confirmation_id, {}, t0);
    const at = (simMinutes: number) => new Date(t0.getTime() + minutes(simMinutes) / config.simSpeed);
    const prep = 10;
    const travel = order.eta_minutes - prep;

    expect((await getOrder(user.userId, order.order_id, at(0.5))).status).toBe("PLACED");
    expect((await getOrder(user.userId, order.order_id, at(1.5))).status).toBe("ACCEPTED");
    expect((await getOrder(user.userId, order.order_id, at(5))).status).toBe("PREPARING");
    const riding = await getOrder(user.userId, order.order_id, at(prep + 0.5));
    expect(riding).toMatchObject({ status: "OUT_FOR_DELIVERY", can_cancel: false });
    const done = await getOrder(user.userId, order.order_id, at(prep + travel + 1));
    expect(done).toMatchObject({ status: "DELIVERED", minutes_remaining: 0 });
    expect(done.timeline.every((step) => step.reached)).toBe(true);
    // Reading again does not move it backwards or duplicate events.
    expect((await getOrder(user.userId, order.order_id, at(2))).status).toBe("DELIVERED");
  });

  it("cancels before pickup, not after, and never someone else's order", async () => {
    const user = await makeUser();
    const other = await makeUser();
    await addToCart(user, "D0001");
    const t0 = new Date();
    const order = await placeOrder(user, (await previewOrder(user, {}, t0)).confirmation_id, {}, t0);

    expect((await appError(() => cancelOrder(other.userId, order.order_id, t0))).code).toBe("NOT_FOUND");
    expect((await appError(() => getOrder(other.userId, order.order_id, t0))).code).toBe("NOT_FOUND");

    const cancelled = await cancelOrder(user.userId, order.order_id, new Date(t0.getTime() + 1000));
    expect(cancelled).toMatchObject({ status: "CANCELLED", can_cancel: false });
    expect((await appError(() => cancelOrder(user.userId, order.order_id))).code).toBe("NOT_CANCELLABLE");
    // A cancelled order stays cancelled however much time passes.
    expect((await getOrder(user.userId, order.order_id, new Date(t0.getTime() + minutes(600)))).status).toBe("CANCELLED");

    await addToCart(user, "D0001");
    const second = await placeOrder(user, (await previewOrder(user, {}, t0)).confirmation_id, {}, t0);
    const afterPickup = new Date(t0.getTime() + minutes(11) / config.simSpeed);
    expect((await appError(() => cancelOrder(user.userId, second.order_id, afterPickup))).code).toBe("NOT_CANCELLABLE");
  });
});
