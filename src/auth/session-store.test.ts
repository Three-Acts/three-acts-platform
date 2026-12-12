import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { clearRejectedSession, createSessionStore, refreshAccountName, type KeyValueStorage } from "./session-store.js";
import { createApiClient } from "../transport/api-client.js";
import { saveAccountProfile, type ApiFetch } from "./client.js";
import type { Session } from "./models.js";

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    token: "tok_123",
    user: { id: "user_1", email: "amy@example.com", name: "Amy", scope: "shop" },
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    ...overrides
  };
}

function makeMemoryStorage(): KeyValueStorage {
  const backing = new Map<string, string>();
  return {
    getItem: (key) => backing.get(key) ?? null,
    setItem: (key, value) => {
      backing.set(key, value);
    },
    removeItem: (key) => {
      backing.delete(key);
    }
  };
}

describe("createSessionStore", () => {
  it("notifies exactly once on idle expiry in memory and storage, including after renewal", (t) => {
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
    for (const storage of [null, makeMemoryStorage()]) {
      const store = createSessionStore({ storage });
      store.set(makeSession());
      const seen: (string | null)[] = [];
      const unsubscribe = store.subscribe(() => seen.push(store.getToken()));
      t.mock.timers.tick(59_999);
      store.set(makeSession({ token: "renewed" }));
      t.mock.timers.tick(1);
      assert.deepEqual(seen, ["renewed"]);
      t.mock.timers.tick(59_999);
      assert.equal(store.getState(), null);
      assert.equal(store.getToken(), null);
      assert.deepEqual(seen, ["renewed", null]);
      unsubscribe();
    }
  });

  it("read expiry and a subsequent timer cannot evict a new tab's login", (t) => {
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
    const storage = makeMemoryStorage();
    const store = createSessionStore({ storage });
    store.set(makeSession());
    const seen: (string | null)[] = [];
    const unsubscribe = store.subscribe(() => seen.push(store.getToken()));
    t.mock.timers.setTime(61_000);
    assert.equal(store.getToken(), null);
    createSessionStore({ storage }).set(makeSession({ token: "other" }));
    t.mock.timers.tick(1);
    assert.equal(store.getToken(), "other");
    assert.deepEqual(seen, [null, "other"]);
    unsubscribe();
  });

  it("persists only the current customer's verified name and preserves bearer and expiry", () => {
    const storage = makeMemoryStorage();
    const store = createSessionStore({ storage });
    const captured = makeSession();
    captured.user.customerId = "c1";
    store.set(captured);
    assert.equal(refreshAccountName(store, captured, { id: "c2", name: "Wrong" }), false);
    assert.equal(refreshAccountName(store, captured, { id: "c1", name: "Amy Doe" }), true);
    assert.deepEqual(createSessionStore({ storage }).getState(), { ...captured, user: { ...captured.user, name: "Amy Doe" } });
    store.set({ ...captured, token: "replacement" });
    assert.equal(refreshAccountName(store, captured, { id: "c1", name: "Late" }), false);
    assert.equal(store.getState()?.user.name, "Amy");
  });

  it("a second tab's rename survives a late phone response and competing renames read the committed name", async () => {
    const storage = makeMemoryStorage();
    const first = createSessionStore({ storage });
    const second = createSessionStore({ storage });
    const original = makeSession();
    original.user.customerId = "c1";
    first.set(original);
    let customer = { id: "c1", name: "Amy", phone: "" };
    let reads = 0;
    for (const patch of [{ phone: "01234" }, { name: "Delayed rename" }]) {
      let finish!: () => void;
      const pending = new Promise<void>((resolve) => { finish = resolve; });
      const write = (async (_path, init) => {
        if (init?.method === "PUT") customer = { ...customer, ...JSON.parse(String(init.body)) };
        else reads++;
        return { customer };
      }) as ApiFetch;
      const slow = (async (path, init) => {
        const response = await write(path, init);
        if (init?.method === "PUT") await pending;
        return response;
      }) as ApiFetch;
      const delayed = saveAccountProfile(first, slow, patch);
      const name = patch.name ? "Amy Young" : "Amy Lee";
      await saveAccountProfile(second, write, { name });
      finish();
      assert.equal((await delayed).customer.name, name);
      assert.equal(first.getState()?.user.name, name);
      assert.equal(second.getState()?.user.name, name);
      assert.equal(refreshAccountName(first, original, { id: "c1", name: "Stale" }), false);
      assert.equal(reads, patch.name ? 1 : 0);
    }
  });

  it("only clears the matching bearer after a protected 401", async () => {
    const store = createSessionStore({ storage: null });
    store.set(makeSession());
    let status = 401;
    const { apiFetch } = createApiClient({
      getAuthToken: store.getToken,
      onUnauthorized: (token) => clearRejectedSession(store, token),
      fetch: async () => Response.json({ ok: false, error: { code: "unauthorized", message: "Rejected" } }, { status })
    });
    await assert.rejects(apiFetch("/auth/sign-in"));
    assert.equal(store.getToken(), "tok_123");
    status = 403;
    await assert.rejects(apiFetch("/auth/account"));
    assert.equal(store.getToken(), "tok_123");
    status = 401;
    const late = apiFetch("/auth/account");
    store.set(makeSession({ token: "new" }));
    await assert.rejects(late);
    assert.equal(store.getToken(), "new");
    await assert.rejects(apiFetch("/auth/account"));
    assert.equal(store.getToken(), null);
  });

  it("starts signed out with no persisted session", () => {
    const store = createSessionStore({ storage: makeMemoryStorage() });
    assert.equal(store.getState(), null);
    assert.equal(store.getToken(), null);
  });

  it("set() persists and getState() reads it back; getToken() shorthands the token", () => {
    const storage = makeMemoryStorage();
    const store = createSessionStore({ storage });
    const session = makeSession();

    store.set(session);

    assert.deepEqual(store.getState(), session);
    assert.equal(store.getToken(), session.token);
  });

  it("persists under the default key as { version: 1, session }", () => {
    const storage = makeMemoryStorage();
    const store = createSessionStore({ storage });
    const session = makeSession();

    store.set(session);

    const raw = storage.getItem("three-acts:session:v1");
    assert.ok(raw);
    assert.deepEqual(JSON.parse(raw!), { version: 1, session });
  });

  it("honors a custom key", () => {
    const storage = makeMemoryStorage();
    const store = createSessionStore({ storage, key: "custom:key" });
    store.set(makeSession());

    assert.equal(storage.getItem("three-acts:session:v1"), null);
    assert.ok(storage.getItem("custom:key"));
  });

  it("set(null) clears the persisted session", () => {
    const storage = makeMemoryStorage();
    const store = createSessionStore({ storage });
    store.set(makeSession());
    store.set(null);

    assert.equal(store.getState(), null);
    assert.equal(storage.getItem("three-acts:session:v1"), null);
  });

  it("drops an expired session on read, returning null", () => {
    const storage = makeMemoryStorage();
    const store = createSessionStore({ storage });
    store.set(makeSession({ expiresAt: new Date(Date.now() - 1_000).toISOString() }));

    assert.equal(store.getState(), null);
    // ...and evicts it from storage rather than leaving stale data behind.
    assert.equal(storage.getItem("three-acts:session:v1"), null);
  });

  it("getState() returns a stable reference across calls when nothing changed", () => {
    const storage = makeMemoryStorage();
    const store = createSessionStore({ storage });
    store.set(makeSession());

    const first = store.getState();
    const second = store.getState();
    assert.equal(first, second);
  });

  it("notifies subscribers on set(), and unsubscribe stops further notifications", () => {
    const store = createSessionStore({ storage: makeMemoryStorage() });
    let calls = 0;
    const unsubscribe = store.subscribe(() => {
      calls += 1;
    });

    store.set(makeSession());
    assert.equal(calls, 1);

    unsubscribe();
    store.set(null);
    assert.equal(calls, 1);
  });

  it("falls back to an in-memory store when no storage is available (e.g. Node)", () => {
    // No `storage` option and no global `localStorage` in this environment,
    // so this exercises the in-memory branch directly.
    const store = createSessionStore();
    const session = makeSession();

    store.set(session);
    assert.deepEqual(store.getState(), session);

    // A second, independently-created store must not share the first's
    // in-memory state.
    const other = createSessionStore();
    assert.equal(other.getState(), null);
  });
});
