import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createPaymentsHandler, definePayments, InvalidWebhookError, PaymentProviderError, paymentNoticePath, paymentSignatureHeader,
  signPaymentMessage, verifyPaymentMessage, websitePaymentPaths, type PaymentAdapter, type PaymentReply
} from "./index.js";

const now = Date.parse("2026-12-22T12:00:00Z");
const attemptId = "2aa65b98-e481-4c1d-b34c-4871f95af56e";
const otherAttempt = "3a6cd0b3-25c8-4797-bde9-ce4c04315722";
const site = "acme/shop";
const siteSecret = "0123456789abcdef0123456789abcdef";
const providerKey = "acme_test_private_key";
const environment = {
  PAYMENT_SITE_SECRET: siteSecret, PAYMENT_MODE: "test", PUBLIC_WORKSPACE: "acme", PUBLIC_SITE: "shop",
  API_ORIGIN: "https://api.example.test/", ACME_KEY: ` ${providerKey}\n`
};
const pending = {
  attemptId, reference: "pay_1", status: "pending" as const, amountMinor: 1234, currency: "zar", redirectUrl: "https://pay.example.test/pay_1"
};
const { redirectUrl: _page, ...withoutPage } = pending;
const paid = { ...withoutPage, status: "paid" as const };

type Setup = { adapter?: Partial<Record<keyof PaymentAdapter, unknown>>; env?: Record<string, string | undefined>; api?: typeof fetch; keyName?: string };

function website({ adapter, env, keyName = "ACME_KEY", api = async () => assert.fail("unexpected notice") }: Setup = {}) {
  const logs: string[] = [];
  const payments = definePayments(({ secret }) => ({
    provider: "acme",
    mode: "test",
    fingerprint: secret(keyName),
    methods: ["card", "eft"],
    currencies: { zar: { min: 500, max: 1_000_000 } },
    start: async () => pending,
    retrieve: async () => ({ payment: paid }),
    find: async () => paid,
    webhook: async () => ({ attemptId, reference: "pay_1" }),
    ...adapter
  } as PaymentAdapter));
  const handle = createPaymentsHandler(payments, { ...environment, ...env }, {
    now: () => now, log: (line) => logs.push(line), fetch: api, timeLimits: { body: 40, start: 40, webhook: 40, notice: 40 }
  });
  return { handle, logs };
}

type Handle = ReturnType<typeof website>["handle"];
type Action = "describe" | "start" | "retrieve" | "find";

/** Ask as the API does, and accept only a reply signed for this request. */
async function ask<T = PaymentReply>(handle: Handle, action: Action, input: unknown = {}): Promise<{ status: number; data: T; code?: string }> {
  const body = JSON.stringify(input);
  const path = websitePaymentPaths[action];
  const signature = await signPaymentMessage(siteSecret, { kind: "api", path, site, body }, now);
  const response = await handle(new Request("https://shop.example.test" + path, {
    method: "POST", body, headers: { [paymentSignatureHeader]: signature }
  }));
  const text = await response.text();
  assert.equal(await verifyPaymentMessage(
    siteSecret, { kind: "reply", request: signature, status: response.status, site, body: text }, response.headers.get(paymentSignatureHeader), now
  ), true, "every answer to a verified request is signed");
  for (const secret of [siteSecret, providerKey]) assert.equal(text.includes(secret), false);
  const data = JSON.parse(text);
  return { status: response.status, data, code: data.error?.code };
}

async function account(handle: Handle) {
  const { data } = await ask<PaymentReply["account"]>(handle, "describe");
  return { provider: data.provider, mode: data.mode, fingerprint: data.fingerprint };
}

async function startRequest(handle: Handle) {
  return {
    attemptId, amountMinor: 1234, currency: "zar", paymentMethod: "card", email: "customer@example.test",
    successUrl: "https://shop.example.test/checkout/complete?attempt=1", cancelUrl: "https://shop.example.test/checkout",
    expiresAt: now / 1000 + 2700, account: await account(handle)
  };
}

function deliver(handle: Handle, body: BodyInit = "{}", headers?: HeadersInit) {
  return handle(new Request("https://shop.example.test/api/payments/webhook", { method: "POST", body, headers }));
}

function assertPrivate(logs: string[]) {
  assert.equal([siteSecret, providerKey].some((secret) => logs.join("\n").includes(secret)), false);
}

test("a website describes its account without revealing the key", async () => {
  const { handle } = website();
  const { status, data } = await ask<Record<string, unknown>>(handle, "describe");
  assert.equal(status, 200);
  const { fingerprint, ...rest } = data;
  assert.deepEqual(rest, { provider: "acme", mode: "test", methods: ["card", "eft"], currencies: { zar: { min: 500, max: 1_000_000 } } });
  assert.match(String(fingerprint), /^[\da-f]{64}$/);
  assert.notEqual((await account(website({ env: { ACME_KEY: "acme_test_rotated" } }).handle)).fingerprint, fingerprint);
});

test("only a current request signed by the API for this website and path reaches the adapter", async () => {
  const untouched = async () => assert.fail("the adapter must not run");
  const { handle } = website({ adapter: { retrieve: untouched } });
  const path = websitePaymentPaths.retrieve;
  const body = JSON.stringify({ attemptId, reference: "pay_1" });
  const message = { kind: "api" as const, path, site, body };
  const signatures = [
    undefined, "t=1,v1=00",
    await signPaymentMessage("f".repeat(32), message, now),
    await signPaymentMessage(siteSecret, message, now - 301_000),
    await signPaymentMessage(siteSecret, { ...message, kind: "website" }, now),
    await signPaymentMessage(siteSecret, { ...message, path: websitePaymentPaths.find }, now),
    await signPaymentMessage(siteSecret, { ...message, site: "acme/main" }, now),
    await signPaymentMessage(siteSecret, { ...message, body: body + " " }, now)
  ];
  for (const signature of signatures) {
    const response = await handle(new Request("https://shop.example.test" + path, {
      method: "POST", body, headers: signature ? { [paymentSignatureHeader]: signature } : {}
    }));
    assert.equal(response.status, 401);
    assert.equal(response.headers.get(paymentSignatureHeader), null);
    assert.deepEqual(await response.json(), { error: { code: "invalid_signature" } });
  }
  assert.equal((await handle(new Request("https://shop.example.test" + path))).status, 405);
  assert.equal((await handle(new Request("https://shop.example.test/api/payments/other", { method: "POST" }))).status, 404);
  const routed = new Request("https://shop.example.test/api/payments/[action]?action=retrieve", {
    method: "POST", body, headers: { [paymentSignatureHeader]: signatures[5]! }
  });
  assert.equal((await handle(routed)).status, 401);
});

test("a payment starts only on the account, amount and method the API reserved", async () => {
  let started: unknown;
  const { handle } = website({ adapter: { start: async (input: unknown) => { started = input; return { ...pending, note: "private" }; } } });
  const request = await startRequest(handle);
  const { account: reserved, ...input } = request;
  assert.deepEqual((await ask(handle, "start", request)).data, { account: reserved, payment: pending });
  assert.deepEqual(started, input);

  started = undefined;
  for (const change of [{ provider: "other" }, { mode: "live" }, { fingerprint: "0".repeat(64) }]) {
    const { status, code } = await ask(handle, "start", { ...request, account: { ...reserved, ...change } });
    assert.deepEqual([status, code], [409, "account_changed"]);
  }
  const invalid = [
    { attemptId: "1" }, { amountMinor: 499 }, { amountMinor: 1_000_001 }, { amountMinor: 12.5 }, { currency: "usd" }, { currency: "toString" },
    { paymentMethod: "paypal" }, { email: undefined }, { successUrl: "http://shop.example.test" }, { cancelUrl: "javascript:alert(1)" },
    { expiresAt: 0 }, { expiresAt: 1.5 }, { expiresAt: now / 1000 }, { expiresAt: request.expiresAt * 1000 }, { account: undefined }
  ];
  for (const change of invalid) {
    const { status, code } = await ask(handle, "start", { ...request, ...change });
    assert.deepEqual([status, code], [400, "invalid_request"], JSON.stringify(change));
  }
  assert.equal(started, undefined);
});

test("a payment that differs from its request is never passed on", async () => {
  const wrong = [
    [{ attemptId: otherAttempt }, /another attempt/], [{ amountMinor: 1 }, /another amount/], [{ amountMinor: "1234" }, /another amount/],
    [{ currency: "usd" }, /another currency/], [{ currency: "ZAR" }, /another currency/], [{ reference: "" }, /another payment reference/],
    [{ status: "succeeded" }, /unknown payment status/], [{ redirectUrl: undefined }, /no payment page/],
    [{ redirectUrl: "http://pay.example.test" }, /plain HTTPS/], [{ redirectUrl: "https://user:pass@pay.example.test" }, /plain HTTPS/],
    [{ redirectUrl: "/pay" }, /plain HTTPS/], [{ redirectUrl: `https://pay.example.test/?key=${providerKey}` }, /secret/],
    [{ redirectUrl: `https://pay.example.test/?key=${encodeURIComponent(siteSecret).replace("0", "%30")}` }, /secret/]
  ] as const;
  for (const [change, reason] of wrong) {
    const { handle, logs } = website({ adapter: { start: async () => ({ ...pending, ...change }) } });
    const { status, code } = await ask(handle, "start", await startRequest(handle));
    assert.deepEqual([status, code], [503, "provider_unavailable"]);
    assert.match(logs.join(), reason);
    assertPrivate(logs);
  }
});

test("retrieve answers for one payment, and for a refund only when asked", async () => {
  const refund = { reference: "ref_1", amountMinor: 200, status: "succeeded" };
  let result: unknown = { payment: { ...paid, redirectUrl: pending.redirectUrl }, refund };
  const { handle } = website({ adapter: { retrieve: async () => result } });
  const request = { attemptId, reference: "pay_1" };
  assert.deepEqual((await ask(handle, "retrieve", request)).data, { account: await account(handle), payment: paid });
  assert.deepEqual((await ask(handle, "retrieve", { ...request, refundReference: "ref_1" })).data.refund, refund);
  result = { payment: paid };
  assert.equal("refund" in (await ask(handle, "retrieve", { ...request, refundReference: "ref_1" })).data, false);

  for (result of [
    undefined, paid, { payment: { ...paid, reference: "pay_2" } }, { payment: { ...paid, attemptId: otherAttempt } },
    { payment: paid, refund: { ...refund, reference: "ref_2" } }, { payment: paid, refund: { ...refund, amountMinor: 1235 } },
    { payment: paid, refund: { ...refund, status: "pending" } }, { payment: pending, refund }
  ]) {
    assert.equal((await ask(handle, "retrieve", { ...request, refundReference: "ref_1" })).code, "provider_unavailable");
  }
});

test("find reports absence only for null", async () => {
  let search = async (): Promise<unknown> => null;
  const { handle } = website({ adapter: { find: () => search() } });
  const request = { attemptId, createdAfter: 1_700_000_000, createdBefore: 1_700_003_000 };
  assert.deepEqual((await ask(handle, "find", request)).data, { account: await account(handle), payment: null });
  search = async () => paid;
  assert.deepEqual((await ask(handle, "find", request)).data.payment, paid);
  for (search of [async () => undefined, async () => false, async () => ({ ...paid, attemptId: otherAttempt }), async () => { throw new PaymentProviderError(404); }]) {
    assert.equal((await ask(handle, "find", request)).code, "provider_unavailable");
  }
  assert.equal((await ask(handle, "find", { ...request, createdBefore: 1 })).code, "invalid_request");
});

test("a webhook reaches the adapter byte for byte and becomes a signed notice with IDs only", async () => {
  const bytes = Uint8Array.from([0xef, 0xbb, 0xbf, 0x7b, 0x0d, 0x0a, 0xff, 0x00, 0x7d]);
  let received: { body: Uint8Array; headers: Headers } | undefined;
  let notice: { url: string; init: RequestInit } | undefined;
  const { handle } = website({
    adapter: {
      webhook: async (request: typeof received) => {
        received = request;
        return { attemptId, reference: "pay_1", refundReference: "ref_1", status: "paid", amountMinor: 1 };
      }
    },
    api: async (url, init) => {
      notice = { url: String(url), init: init! };
      return Response.json({ ok: true });
    }
  });
  assert.equal((await deliver(handle, bytes, { "x-acme-signature": "abc" })).status, 200);
  assert.deepEqual(received?.body, bytes);
  assert.equal(received?.headers.get("x-acme-signature"), "abc");

  assert.ok(notice);
  const { url, init } = notice;
  const headers = new Headers(init.headers);
  const body = String(init.body);
  assert.equal(url, "https://api.example.test/api/finance/payments/notice");
  assert.deepEqual(JSON.parse(body), { attemptId, reference: "pay_1", refundReference: "ref_1" });
  assert.deepEqual([init.method, init.redirect, headers.get("x-workspace"), headers.get("x-site")], ["POST", "error", "acme", "shop"]);
  assert.equal(await verifyPaymentMessage(
    siteSecret, { kind: "website", path: paymentNoticePath, site, body }, headers.get(paymentSignatureHeader), now
  ), true);
});

test("the provider hears success only once the API accepted the notice", async () => {
  // 202 means that a refund is not final yet. Its result arrives as another message.
  let api: typeof fetch = async () => new Response(null, { status: 202 });
  const { handle, logs } = website({ api: (...input) => api(...input) });
  assert.equal((await deliver(handle)).status, 200);
  for (api of [
    async () => new Response(null, { status: 404 }), async () => new Response(null, { status: 500 }),
    async () => { throw new TypeError("fetch failed"); }, () => new Promise<Response>(() => undefined)
  ]) assert.equal((await deliver(handle)).status, 503);
  assert.match(logs.join("\n"), /HTTP 404[^]*HTTP 500[^]*could not be reached/);
});

test("other events are accepted without a notice, and doubtful ones are sent again", async () => {
  assert.equal((await deliver(website({ adapter: { webhook: async () => null } }).handle)).status, 200);
  const cases = [
    [async () => { throw new InvalidWebhookError(); }, 400], [async () => { throw new PaymentProviderError(); }, 503],
    [async () => undefined, 503], [async () => ({ attemptId }), 503], [async () => ({ attemptId: "1", reference: "pay_1" }), 503],
    [() => new Promise(() => undefined), 503]
  ] as const;
  for (const [webhook, status] of cases) {
    const { handle, logs } = website({ adapter: { webhook } });
    assert.equal((await deliver(handle)).status, status);
    assert.equal(logs.length, 1);
  }
});

test("large and slow requests are cut off", async () => {
  let aborted = false;
  const { handle, logs } = website({
    adapter: {
      start: (_request: unknown, signal: AbortSignal) => new Promise(() => signal.addEventListener("abort", () => { aborted = true; }))
    }
  });
  assert.equal((await ask(handle, "start", await startRequest(handle))).code, "provider_unavailable");
  assert.equal(aborted, true);
  assert.match(logs.join(), /No answer within/);

  const message = "x".repeat(64 * 1024 + 1);
  const signature = await signPaymentMessage(siteSecret, { kind: "api", path: websitePaymentPaths.describe, site, body: message }, now);
  const oversized = new Request("https://shop.example.test" + websitePaymentPaths.describe, {
    method: "POST", body: message, headers: { [paymentSignatureHeader]: signature }
  });
  assert.equal((await handle(oversized)).status, 400);
  assert.equal((await deliver(handle, "x".repeat(256 * 1024 + 1))).status, 400);
  const stalled = new Request("https://shop.example.test/api/payments/webhook", {
    method: "POST", body: new ReadableStream({ start: () => undefined }), duplex: "half"
  } as RequestInit);
  assert.equal((await handle(stalled)).status, 503);
});

test("payments stay off until the website is set up, and the log names the variable", async () => {
  const off = async (handle: Handle) => {
    const response = await handle(new Request("https://shop.example.test/api/payments/describe", { method: "POST" }));
    assert.deepEqual([response.status, await response.json()], [503, { error: { code: "payments_off" } }]);
  };
  const quiet: string[] = [];
  const none = createPaymentsHandler(undefined, environment, { now: () => now, log: (line) => quiet.push(line) });
  assert.equal((await ask(none, "describe")).code, "payments_off");
  assert.equal((await deliver(none)).status, 503);
  await off(createPaymentsHandler(undefined, {}, { log: (line) => quiet.push(line) }));
  assert.deepEqual(quiet, []);

  for (const [name, value] of [
    ["PAYMENT_SITE_SECRET", undefined], ["PAYMENT_SITE_SECRET", "too-short"], ["PUBLIC_WORKSPACE", undefined],
    ["PUBLIC_SITE", "Not A Slug"], ["API_ORIGIN", undefined], ["API_ORIGIN", "http://api.example.test"]
  ] as const) {
    const { handle, logs } = website({ env: { [name]: value } });
    await off(handle);
    assert.match(logs.join(), new RegExp(`Check ${name} `));
    if (value) assert.equal(logs.join().includes(value), false);
  }

  const live = { mode: "live" };
  for (const [adapter, env, reason] of [
    [{}, { PAYMENT_MODE: undefined }, /Set PAYMENT_MODE=test/], [{}, { PAYMENT_MODE: "live" }, /Set PAYMENT_MODE=test/],
    [live, {}, /Remove PAYMENT_MODE/], [live, { PAYMENT_MODE: "production" }, /Remove PAYMENT_MODE/], [{}, { ACME_KEY: " " }, /Check ACME_KEY /],
    [{ provider: "Acme Pay" }, {}, /"provider"/], [{ methods: [] }, {}, /"methods"/], [{ currencies: { ZAR: { min: 1, max: 2 } } }, {}, /"currencies"/]
  ] as const) {
    const { handle, logs } = website({ adapter, env });
    assert.equal((await ask(handle, "describe")).code, "payments_off");
    assert.match(logs.join(), reason);
    assertPrivate(logs);
  }
  const exposed = website({ keyName: "PUBLIC_ACME_KEY", env: { PUBLIC_ACME_KEY: providerKey } });
  assert.equal((await ask(exposed.handle, "describe")).code, "payments_off");
  assert.match(exposed.logs.join(), /PUBLIC_ACME_KEY is copied into browser code/);
  assertPrivate(exposed.logs);

  const { handle } = website({ adapter: live, env: { PAYMENT_MODE: undefined, API_ORIGIN: undefined, PUBLIC_API_URL: "https://api.example.test/api" } });
  assert.equal((await account(handle)).mode, "live");
});

test("an adapter's own error text never reaches a reply or the log", async () => {
  const leak = async () => { throw Object.assign(new RangeError(`Refused ${providerKey}\n    at ${siteSecret}`), { cause: providerKey }); };
  const { handle, logs } = website({ adapter: { retrieve: leak, webhook: leak } });
  assert.equal((await ask(handle, "retrieve", { attemptId, reference: "pay_1" })).code, "provider_unavailable");
  const response = await deliver(handle);
  assert.equal((await response.text()).includes(providerKey), false);
  assert.match(logs.join("\n"), /^\[payments\] retrieve: The adapter failed with RangeError at .*handler\.test/);
  assertPrivate(logs);
});
