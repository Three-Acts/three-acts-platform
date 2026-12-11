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
