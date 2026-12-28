import assert from "node:assert/strict";
import { test } from "node:test";
import { createWebsiteClient } from "../site.js";
import type { CheckoutRequest, HostedCheckoutResponse, QuoteResponse } from "./api-contract.js";

const fixtures = [
  { site: "card-store", provider: "stripe", paymentMethod: "card", currency: "USD" },
  { site: "eft-store", provider: "bank-fixture", paymentMethod: "eft", currency: "ZAR" }
] as const;

// This is a transport contract fixture. Signature and reference validation
// run separately in the API's adapter and checkout suites.
test("two scoped sites use the same checkout calls through retry, return, cancellation and delayed settlement", async t => {
  const workspace = "checkout-fixture";
  const attempts = new Map<string, { provider: string; payment: HostedCheckoutResponse["payment"]; transitions: number }>();
  const selected = new Map<string, string>(fixtures.map(f => [f.site, f.provider]));
  const respond = (data: unknown) => Response.json({ ok: true, data });
  const lines = [{ slug: "starter", quantity: 1 }];

  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const headers = new Headers(init.headers);
    const fixture = fixtures.find(f => f.site === headers.get("X-Site"));
    assert.ok(fixture);
    assert.equal(headers.get("X-Workspace"), workspace);
    const { site, paymentMethod, currency } = fixture;
    const provider = selected.get(site);
    if (url.pathname === "/api/shop/quote") {
      assert.equal(init.method, "POST");
      return respond({
        revision: "fixture", currency, pricedLines: [{ ...lines[0], title: "Starter", sku: "ONE", unitPrice: 12 }],
        payment: { mode: "hosted", provider, methods: [paymentMethod] },
        breakdown: { currency, itemCount: 1, merchandiseInclVat: 12, subtotal: 12, discountTotal: 0,
          taxTotal: 0, shippingTotal: 0, total: 12, freeShipping: true }
      } satisfies QuoteResponse);
    }
    const key = headers.get("Idempotency-Key");
    assert.ok(key);
    const identity = site + "/" + key;
    if (url.pathname === "/api/shop/checkout") {
      assert.equal(init.method, "POST");
      const body: CheckoutRequest = JSON.parse(String(init.body));
      assert.equal(body.paymentMethod, paymentMethod);
      assert.equal("provider" in body, false);
      assert.ok(provider);
      if (!attempts.has(identity)) {
        attempts.set(identity, { provider, transitions: 0, payment: { attemptId: crypto.randomUUID(), status: "pending" } });
        throw new Error("Lost first checkout response");
      }
    } else {
      assert.equal(url.pathname, "/api/shop/checkout/status");
      assert.equal(init.method ?? "GET", "GET");
      assert.equal(init.body, undefined);
      assert.deepEqual([...url.searchParams.keys()], ["attempt"]);
      assert.equal(url.searchParams.get("attempt"), attempts.get(identity)?.payment.attemptId);
    }
    return respond({ payment: attempts.get(identity)!.payment });
  });

  for (const { site, provider } of fixtures) {
    const { commerce } = createWebsiteClient({ workspace, site, storage: null, baseUrl: "https://fixture.example/api" });
    for (const result of ["paid", "expired"] as const) {
      selected.set(site, provider);
      const quote = await commerce.quote({ lines, shippingMethod: "collection", country: "ZA" });
      assert.equal(quote.payment?.provider, provider);
      const order: CheckoutRequest = {
        lines, customer: { name: "Guest", email: "guest@example.test" },
        shipping: { name: "Guest", address: "", city: "", postalCode: "", country: "ZA", method: "collection" },
        paymentMethod: quote.payment!.methods[0]
      };
      const options = { idempotencyKey: crypto.randomUUID() };
      await assert.rejects(commerce.startCheckout(order, options), { code: "network_error" });
      const started = await commerce.startCheckout(order, options);
      assert.ok("payment" in started);
      const id = started.payment.attemptId;
      const pending = attempts.get(site + "/" + options.idempotencyKey)!;
      selected.set(site, "replacement");
      const read = (returned: URL) => commerce.getCheckoutStatus(returned.searchParams.get("attempt")!, options);
      const success = new URL(`https://fixture.example/checkout/complete?attempt=${id}`);
      const canceled = new URL(`https://fixture.example/checkout?paymentCanceled=1&attempt=${id}`);
      for (const returned of [success, canceled, success]) assert.equal((await read(returned)).payment.status, "pending");
      function verifiedEvent(source: string) {
        if (source !== pending.provider || pending.payment.status !== "pending") return;
        pending.payment = { attemptId: id, status: result, ...(result === "paid" && { orderNumber: "TA-" + id }) };
        pending.transitions++;
      }
      verifiedEvent("replacement");
      assert.equal((await read(success)).payment.status, "pending");
      verifiedEvent(provider);
      verifiedEvent(provider);
      assert.equal(pending.transitions, 1);
      assert.deepEqual((await read(canceled)).payment, pending.payment);
      assert.equal((await read(success)).payment.status, result);
    }
  }
  assert.equal(attempts.size, 4);
});
