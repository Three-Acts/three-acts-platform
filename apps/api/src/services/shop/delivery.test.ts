import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { cloneSeedCollections } from "../../domains/cms-schema/seed/index.js";
import { MemoryDataStore } from "../cms/memory-store.js";
import { setDataStoreForTests } from "../cms/resolve-store.js";
import { findRecords } from "../cms/service.js";
import { toOrder } from "../../domains/ecommerce/index.js";
import { checkout, prepareHostedCheckout, quote, quoteDestination, validateCheckout } from "./checkout.js";

const shipping = { name: "Recipient", address: "1 Delivery Road", city: "London", country: "GB", postalCode: "E1", method: "domestic" };
const billing = { name: "Buyer", address: "4 Billing Way", city: "Cape Town", country: "ZA", postalCode: "8001" };
const request = {
  lines: [{ slug: "web-app", quantity: 1 }],
  customer: { name: "Buyer", email: "buyer@example.test" }, paymentMethod: "card", shipping
};

function fixture(context: TestContext) {
  const previous = process.env;
  process.env = { ...previous, PAYMENT_PROVIDER: "mock", PAYMENT_RETURN_ORIGIN: "https://shop.example.test" };
  delete process.env.SHOP_PRICING;
  const seed = cloneSeedCollections();
  const product = seed.products.find(({ values }) => values.slug === "web-app")!;
  product.values = { ...product.values, price: 100, currency: "ZAR", inventory: 3 };
  product.liveValues = { ...product.values };
  setDataStoreForTests(new MemoryDataStore(() => seed));
  context.after(() => {
    setDataStoreForTests(undefined);
    process.env = previous;
  });
}

function enableDelivery() {
  process.env.SHOP_PRICING = JSON.stringify({
    currency: "ZAR", vatRate: 0, pricesIncludeVat: false,
    shipping: { delivery: true, domesticCountry: "ZA", domestic: 10, international: 25, freeOverInclVat: 500 }
  });
}

test("address parsing is deterministic and delivery accepts matching or distinct validated billing", (context) => {
  fixture(context);
  assert.equal(validateCheckout(request).billing, undefined);
  const separate = validateCheckout({ ...request, billing });
  enableDelivery();
  assert.deepEqual(validateCheckout({ ...request, billing }), separate);
  assert.equal(validateCheckout(request).billing, undefined);
  assert.deepEqual(validateCheckout({ ...request, billing: shipping }).billing, {
    name: "Recipient", address: "1 Delivery Road", city: "London", country: "GB", postalCode: "E1"
  });
  assert.throws(() => validateCheckout({ ...request, billing: { ...billing, city: " " } }), /billing.city/);
  assert.throws(() => validateCheckout({ ...request, billing: { ...billing, country: "123" } }), /billing.country/);
});

test("free delivery mode changes preserve exact replays and block fresh stale orders in both directions", async (context) => {
  fixture(context);
  function mode(delivery: boolean) {
    process.env.SHOP_PRICING = JSON.stringify({
      currency: "ZAR", vatRate: 0, pricesIncludeVat: false,
      shipping: { delivery, domesticCountry: "ZA", domestic: 0, international: 0, freeOverInclVat: 0 }
    });
  }
  const first = "simulated:12f7aaea-39c1-4c07-93b4-4e5dea230006";
  const second = "simulated:dcdf6b8e-623e-4456-8e89-b587ab431d64";
  const attempt = "9b39222d-9414-44a6-ab59-74c5ad1d71c0";
  const estimate = () => quote({ lines: request.lines, country: shipping.country, shippingMethod: shipping.method });
  mode(false);
  const digital = await estimate();
  const digitalRequest = { ...request, acceptedQuote: { revision: digital.revision, totalMinor: 10000, currency: "ZAR" } };
  const placed = await checkout(validateCheckout(digitalRequest), null, first);
  mode(true);
  const physical = await estimate();
  assert.deepEqual(physical.breakdown, digital.breakdown);
  assert.notEqual(physical.revision, digital.revision);
  assert.deepEqual(await checkout(validateCheckout(digitalRequest), null, first), placed);
  await assert.rejects(checkout(validateCheckout(digitalRequest), null, second), { code: "fulfillment_changed" });
  await assert.rejects(prepareHostedCheckout(validateCheckout(digitalRequest), null, attempt), { code: "fulfillment_changed" });
  await assert.rejects(checkout(validateCheckout({ ...digitalRequest, billing }), null, second), { code: "quote_changed" });
  const deliveryRequest = { ...request, billing, acceptedQuote: { revision: physical.revision, totalMinor: 10000, currency: "ZAR" } };
  const delivered = await checkout(validateCheckout(deliveryRequest), null, second);
  assert.deepEqual(delivered.order.billing, billing);
  mode(false);
  assert.deepEqual(await checkout(validateCheckout(deliveryRequest), null, second), delivered);
  await assert.rejects(checkout(validateCheckout(deliveryRequest), null), { code: "fulfillment_changed" });
  await assert.rejects(prepareHostedCheckout(validateCheckout(deliveryRequest), null, attempt), { code: "fulfillment_changed" });
  const orders = await findRecords("orders", ({ values }) => values.customerEmail === request.customer.email);
  assert.equal(orders.length, 2);
});

test("quote, hosted plan, staff order and receipt use the recipient destination and keep billing separate", async (context) => {
  fixture(context);
  enableDelivery();
  const input = validateCheckout({ ...request, billing: { ...billing, city: " Cape Town ", country: "za" } });
  const priced = await quote({ lines: input.lines, shippingMethod: "domestic", country: input.shipping.country });
  assert.equal(priced.breakdown.shippingTotal, 25);
  input.acceptedQuote = { revision: priced.revision, currency: priced.currency, totalMinor: 12500 };
  const visitSource = '{"ads":[],"pages":["/shop"]}';
  const plan = await prepareHostedCheckout(input, null, "9b39222d-9414-44a6-ab59-74c5ad1d71c0", visitSource);
  assert.equal(plan.snapshot.order.visit_source, visitSource);
  assert.equal(plan.amountMinor, 12500);
  assert.equal(plan.snapshot.order.shipping_city, shipping.city);
  assert.equal(plan.snapshot.order.billing_city, billing.city);
  const { order } = await checkout(input, null);
  assert.equal(order.shippingCity, shipping.city);
  assert.equal(order.total, 125);
  assert.deepEqual(order.billing, billing);
  const [staff] = await findRecords("orders", ({ id }) => id === order.id);
  assert.equal(staff.values.shippingAddress, shipping.address);
  assert.equal(staff.values.billingAddress, billing.address);
});

test("a shop that offers both hands a collected order over without a fee, a shipping address or a VAT escape", async (context) => {
  fixture(context);
  function mode(settings: Record<string, unknown>) {
    process.env.SHOP_PRICING = JSON.stringify({
      currency: "ZAR", vatRate: 0.15, pricesIncludeVat: false,
      shipping: { delivery: true, domesticCountry: "ZA", domestic: 115, international: 250, freeOverInclVat: null, ...settings }
    });
  }
  mode({ offerCollection: true });
  assert.deepEqual(quoteDestination(), { defaultCountry: "ZA", delivery: true, collection: true });

  // The buyer lives abroad. Delivered, the order leaves the country without VAT. Collected, it doesn't.
  const estimate = (shippingMethod: string, country = billing.country) => quote({ lines: request.lines, country, shippingMethod });
  const delivered = await estimate("domestic", "GB");
  assert.deepEqual([delivered.breakdown.taxTotal, delivered.breakdown.shippingTotal, delivered.breakdown.total], [0, 250, 350]);
  const collected = await estimate("collection", "GB");
  assert.deepEqual([collected.breakdown.taxTotal, collected.breakdown.shippingTotal, collected.breakdown.total], [15, 0, 115]);

  const acceptedQuote = { revision: collected.revision, currency: "ZAR", totalMinor: 11500 };
  const buyer = { name: "Buyer", address: "4 Billing Way", city: "London", country: "GB", postalCode: "E1" };
  const input = validateCheckout({ ...request, shipping: { ...buyer, method: "collection" }, acceptedQuote });
  const key = "simulated:5b1f1c9e-6a52-4d0e-9a55-0d3c2f4a7b10";
  const placed = await checkout(input, null, key);
  assert.equal(placed.order.collection, true);
  assert.deepEqual(placed.order.billing, buyer);
  assert.equal(placed.order.total, 115);
  const [staff] = await findRecords("orders", ({ id }) => id === placed.order.id);
  assert.deepEqual([staff.values.shippingName, staff.values.shippingAddress, staff.values.shippingCountry], ["Collection", "", ""]);
  assert.equal(staff.values.billingAddress, buyer.address);
  assert.equal(toOrder(staff).collection, true);

  const attempt = "9b39222d-9414-44a6-ab59-74c5ad1d71c0";
  const plan = await prepareHostedCheckout(input, null, attempt);
  assert.deepEqual([plan.amountMinor, plan.snapshot.order.shipping_name, plan.snapshot.order.shipping_address, plan.snapshot.order.billing_city],
    [11500, "Collection", "", "London"]);

  // Delivery in the same shop still asks for both addresses, and is never marked as collected.
  await assert.rejects(checkout(validateCheckout(request), null), { code: "fulfillment_changed" });
  assert.equal((await checkout(validateCheckout({ ...request, billing }), null)).order.collection, undefined);

  // Once collection is off, a page still offering it is refused, and a retry of the placed order is not.
  mode({});
  await assert.rejects(estimate("collection"), /Collection is unavailable/);
  await assert.rejects(checkout(input, null), { code: "fulfillment_changed" });
  assert.deepEqual(await checkout(input, null, key), placed);
});
