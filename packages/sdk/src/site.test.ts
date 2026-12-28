import assert from "node:assert/strict";
import { test } from "node:test";
import { createWebsiteClient } from "./site.js";

test("a website session is isolated by API base, workspace and site", () => {
  const state = new Map<string, string>();
  const storage = {
    getItem: (key: string) => state.get(key) ?? null,
    setItem: (key: string, value: string) => { state.set(key, value); },
    removeItem: (key: string) => { state.delete(key); }
  };
  const config = { workspace: "acme", site: "store", baseUrl: "https://api.example.com/api", storage };
  createWebsiteClient(config).session.set({
    token: "fixture-token", user: { id: "person", email: "shopper@example.com", name: "Shopper", scope: "shop" },
    expiresAt: new Date(Date.now() + 60_000).toISOString()
  });

  assert.equal(createWebsiteClient({ ...config, baseUrl: `${config.baseUrl}/` }).session.getToken(), "fixture-token");
  assert.equal(createWebsiteClient({ ...config, baseUrl: "https://preview.example.com/api" }).session.getToken(), null);
  assert.equal(createWebsiteClient({ ...config, workspace: "another-client" }).session.getToken(), null);
  assert.equal(createWebsiteClient({ ...config, site: "other-site" }).session.getToken(), null);
  assert.equal(createWebsiteClient({ ...config, storage: null }).session.getToken(), null);
});

test("simulated checkout keys cannot be mistaken for hosted attempts and the old call remains headerless", async (t) => {
  const keys: (string | null)[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    keys.push(new Headers(init.headers).get("idempotency-key"));
    return Response.json({ ok: true, data: {} });
  });
  const { commerce } = createWebsiteClient({ workspace: "demo", site: "store", storage: null });
  const purchase: Parameters<typeof commerce.checkout>[0] = {
    lines: [{ slug: "sample", quantity: 1 }], customer: { name: "Guest", email: "demo@example.test" },
    paymentMethod: "card",
    shipping: { name: "Guest", address: "1 Road", city: "Town", country: "US", postalCode: "12345", method: "domestic" }
  };
  const attempt = { idempotencyKey: crypto.randomUUID() };
  await commerce.checkout(purchase);
  await commerce.checkout(purchase, attempt);
  await commerce.checkout(purchase, attempt);
  await commerce.startCheckout(purchase, attempt);
  const demo = `simulated:${attempt.idempotencyKey}`;
  assert.deepEqual(keys, [null, demo, demo, attempt.idempotencyKey]);
});
