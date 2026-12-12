import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { ApiRequestError, createApiClient, createWebsiteClient } from "./index.js";

test("a single view cancellation reaches public, signed-in and direct reads", { timeout: 2000 }, async (t) => {
  const previous = Promise.withResolvers<void>();
  const calls: { path: string; init: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (path: string, init: RequestInit) => {
    calls.push({ path, init });
    if (path.endsWith("/new")) return Response.json({ ok: true, data: { product: { slug: "new" } } });
    await previous.promise;
    return Response.json({ ok: false, error: { code: "unauthorized", message: "expired" } }, { status: 401 });
  });
  const scope = { workspace: "demo", site: "shop", storage: null };
  const { session, account, commerce, forms, site, training } = createWebsiteClient(scope);
  session.set({
    token: "current", user: { id: "viewer", email: "viewer@example.com", name: "Viewer", scope: "shop" },
    expiresAt: new Date(Date.now() + 60_000).toISOString()
  });
  const controller = new AbortController();
  // Extra values from a caller must never override a read's method or headers.
  const options = { signal: controller.signal, method: "DELETE", headers: { Authorization: "unexpected" } };
  const quote = { lines: [], country: "ZA", shippingMethod: "domestic" as const };
  const reads = [
    site.features(options), account.get(options), forms.definition("custom-enquiry", options),
    training.read("lesson", options),
    commerce.products(options), commerce.product("old", options), commerce.reviews("old", options),
    commerce.validateDiscount({ code: "WELCOME", lines: [] }, options),
    commerce.quote(quote, options), commerce.quote(quote, controller.signal),
    commerce.orders(options), commerce.order("A-1", options),
    commerce.getCheckoutStatus("pending", { idempotencyKey: "key", signal: controller.signal }),
    createApiClient(scope).apiFetch("/shop/products/old", { signal: controller.signal })
  ];
  const outcomes = Promise.allSettled(reads);
  await setImmediate();
  assert.equal(calls.length, reads.length);
  controller.abort("next product");
  for (const outcome of await outcomes) {
    assert.equal(outcome.status, "rejected");
    assert(outcome.reason instanceof ApiRequestError && outcome.reason.kind === "aborted");
  }
  for (const { path, init } of calls) {
    const headers = new Headers(init.headers);
    assert.equal(init.signal?.reason, "next product", path);
    assert.equal(headers.get("X-Workspace"), "demo");
    assert.equal(headers.get("X-Site"), "shop");
    const signedIn = /\/auth\/(account|training)|\/shop\/(orders|checkout)/.test(path);
    assert.equal(headers.get("Authorization"), signedIn ? "Bearer current" : null, path);
    if (path.includes("/forms/definitions")) assert.equal(init.credentials, "omit");
    if (path.includes("/checkout/status")) assert.equal(headers.get("Idempotency-Key"), "key");
    const post = path.endsWith("/quote") || path.endsWith("/discounts/validate");
    assert.equal(init.method ?? "GET", post ? "POST" : "GET", path);
  }

  assert.equal((await commerce.product("new")).product.slug, "new");
  previous.resolve();
  await setImmediate();
  assert.equal(session.getToken(), "current");
});
