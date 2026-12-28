import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createCartStore } from "./cart-store.js";
import type { KeyValueStorage } from "./cart-store.js";

function fakeStorage(): KeyValueStorage {
  const data = new Map<string, string>();
  return {
    getItem: (key) => (data.has(key) ? (data.get(key) as string) : null),
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    }
  };
}

describe("createCartStore", () => {
  it("adds a line and accumulates quantity on repeat adds", () => {
    const store = createCartStore({ storage: fakeStorage() });
    store.add("house-blend-350g", 2);
    assert.deepEqual(store.getState().lines, [{ slug: "house-blend-350g", quantity: 2 }]);
    store.add("house-blend-350g", 1);
    assert.equal(store.getState().lines[0].quantity, 3);
  });

  it("setQuantity updates an existing line and setQuantity(slug, 0) removes it", () => {
    const store = createCartStore({ storage: fakeStorage() });
    store.add("aeropress-go", 1);
    store.setQuantity("aeropress-go", 5);
    assert.equal(store.getState().lines[0].quantity, 5);
    store.setQuantity("aeropress-go", 0);
    assert.deepEqual(store.getState().lines, []);
  });

  it("clamps quantity to 1..99", () => {
    const store = createCartStore({ storage: fakeStorage() });
    store.add("aeropress-go", 500);
    assert.equal(store.getState().lines[0].quantity, 99);
    store.setQuantity("aeropress-go", -5);
    assert.deepEqual(store.getState().lines, []);
    store.add("comandante-c40-grinder", 0);
    assert.equal(store.getState().lines[0].quantity, 1);
  });

  it("remove drops a single line, clear empties the cart", () => {
    const store = createCartStore({ storage: fakeStorage() });
    store.add("a", 1);
    store.add("b", 1);
    store.remove("a");
    assert.deepEqual(store.getState().lines.map((l) => l.slug), ["b"]);
    store.clear();
    assert.deepEqual(store.getState().lines, []);
  });

  it("sets and clears a discount code", () => {
    const store = createCartStore({ storage: fakeStorage() });
    store.setDiscountCode("WELCOME10");
    assert.equal(store.getState().discountCode, "WELCOME10");
    store.setDiscountCode(undefined);
    assert.equal(store.getState().discountCode, undefined);
  });

  it("persists across store instances sharing the same storage and key", () => {
    const storage = fakeStorage();
    const store1 = createCartStore({ storage, key: "test:cart" });
    store1.add("house-blend-350g", 2);
    store1.setDiscountCode("WELCOME10");

    const store2 = createCartStore({ storage, key: "test:cart" });
    assert.deepEqual(store2.getState().lines, [{ slug: "house-blend-350g", quantity: 2 }]);
    assert.equal(store2.getState().discountCode, "WELCOME10");
  });

  it("ignores a corrupt (non-JSON) persisted payload", () => {
    const storage = fakeStorage();
    storage.setItem("three-acts:cart:v1", "{not json");
    const store = createCartStore({ storage });
    assert.deepEqual(store.getState().lines, []);
  });

  it("ignores a persisted payload from a different version", () => {
    const storage = fakeStorage();
    storage.setItem("three-acts:cart:v1", JSON.stringify({ version: 2, lines: [{ slug: "x", quantity: 1 }] }));
    const store = createCartStore({ storage });
    assert.deepEqual(store.getState().lines, []);
  });

  it("uses the default localStorage-style key when none is given", () => {
    const storage = fakeStorage();
    const store = createCartStore({ storage });
    store.add("x", 1);
    assert.ok(storage.getItem("three-acts:cart:v1"));
  });

  it("returns a stable snapshot reference until the state changes (useSyncExternalStore contract)", () => {
    const store = createCartStore({ storage: fakeStorage() });
    const first = store.getState();
    const second = store.getState();
    assert.equal(first, second);
    store.add("x", 1);
    const third = store.getState();
    assert.notEqual(second, third);
    const fourth = store.getState();
    assert.equal(third, fourth);
  });

  it("notifies subscribers on change and stops after unsubscribe", () => {
    const store = createCartStore({ storage: fakeStorage() });
    let calls = 0;
    const unsubscribe = store.subscribe(() => {
      calls += 1;
    });
    store.add("x", 1);
    assert.equal(calls, 1);
    unsubscribe();
    store.add("x", 1);
    assert.equal(calls, 1);
  });
});

describe("durable cart edits", () => {
  it("checks remaining stock against the latest cart and separates units from slots", async () => {
    const storage = fakeStorage();
    const a = createCartStore({ storage });
    const b = createCartStore({ storage });
    const slot = { type: "add", slug: "service", quantity: 1, maxQuantity: 2 } as const;
    await a.mutate(slot);
    await b.mutate(slot);
    assert.equal((await a.mutate(slot)).reason, "stock");
    assert.equal(a.getState().lines[0].quantity, 2);
    for (let i = 1; i < 50; i++) a.add("item-" + i);
    assert.equal((await b.mutate({ ...slot, slug: "extra" })).reason, "line-limit");
    assert.ok((await b.mutate({ ...slot, slug: "item-1" })).ok);
    b.setQuantity("new-item", 1);
    assert.equal(b.getState().lines.length, 50);
    assert.equal(b.getState().lines[1].quantity, 2);
  });

  it("retains option identity through a reload, quantity change and conditional replacement", async () => {
    const storage = fakeStorage();
    const a = createCartStore({ storage });
    const option = { slug: "edition", productId: "one", sku: "STD", quantity: 1 };
    await a.mutate({ type: "add", ...option });
    const b = createCartStore({ storage });
    b.setQuantity(option.slug, 2);
    assert.deepEqual(b.getState().lines[0], { ...option, quantity: 2 });
    assert.equal((await b.mutate({ type: "add", ...option, sku: "PRO" })).reason, "identity");
    const before = b.getLineRevision(option.slug);
    const expected = b.getState();
    assert.ok(b.replace({ ...expected, discountCode: "SALE" }, expected));
    assert.equal(b.getLineRevision(option.slug), before);
    b.remove(option.slug);
    await b.mutate({ type: "add", ...option, quantity: 2 });
    assert.notEqual(b.getLineRevision(option.slug), before);
    assert.equal(createCartStore({ storage }).getLineRevision(option.slug), b.getLineRevision(option.slug));
  });

  it("serializes disjoint edits against latest storage, rejects stale same-line and whole-cart writes", async () => {
    const storage = fakeStorage();
    const a = createCartStore({ storage });
    const b = createCartStore({ storage });
    a.add("tea");
    b.add("coffee");
    a.setQuantity("tea", 3);
    b.setQuantity("coffee", 2);
    a.remove("tea");
    const expected = b.getState();
    let called = false;
    const result = await b.mutate({ type: "replace", cart: { ...expected, lines: [] }, expected,
      beforeCommit: async () => { called = true; return true; } });
    assert.equal(result.reason, "conflict");
    assert.equal(called, false);
    assert.equal((await b.mutate({ type: "setDiscountCode", code: "OLD", expected })).reason, "conflict");
    await b.retrySave();
    assert.deepEqual(b.getState().lines, [{ slug: "coffee", quantity: 2 }]);
    a.setQuantity("coffee", 4);
    assert.equal((await b.mutate({ type: "remove", slug: "coffee" })).reason, "conflict");
    assert.equal(b.getPersistence(), "conflict");
    assert.equal(createCartStore({ storage }).getState().lines[0].quantity, 4);
  });

  it("detects sibling commits after successful readbacks without Web Locks or timely storage events", async (t) => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
    const browser = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    const events = new EventTarget();
    Object.defineProperty(globalThis, "window", { value: events, configurable: true });
    Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, "window", previous);
      else Reflect.deleteProperty(globalThis, "window");
      if (browser) Object.defineProperty(globalThis, "navigator", browser);
      else Reflect.deleteProperty(globalThis, "navigator");
    });
    const storage = fakeStorage();
    const a = createCartStore({ storage });
    // Hold B's read at the common empty parent, then let both writes verify in sequence.
    const b = createCartStore({ storage });
    const originalRead = storage.getItem;
    const common = originalRead("three-acts:cart:v1");
    await a.mutate({ type: "add", slug: "tea", quantity: 1 });
    storage.getItem = () => { storage.getItem = originalRead; return common; };
    await b.mutate({ type: "add", slug: "coffee", quantity: 1 });
    assert.equal(a.getPersistence(), "saved");
    assert.equal(b.getPersistence(), "saved");
    assert.equal(b.getState().lines.length, 1);
    const notify = () => events.dispatchEvent(Object.assign(new Event("storage"), {
      key: "three-acts:cart:v1", newValue: "{}"
    }));
    notify();
    notify();
    assert.deepEqual(a.getState().lines.map((line) => line.slug).sort(), ["coffee", "tea"]);
    assert.deepEqual(b.getState(), a.getState());
    b.remove("tea");
    notify();
    assert.deepEqual(a.getState().lines, [{ slug: "coffee", quantity: 1 }]);
    const write = storage.setItem;
    storage.setItem = () => { throw new Error("full"); };
    a.add("cocoa");
    storage.setItem = write;
    b.add("sugar");
    notify();
    assert.equal(a.getState().lines.at(-1)?.slug, "cocoa");
    await a.retrySave();
    notify();
    assert.deepEqual(b.getState().lines.map((line) => line.slug).sort(), ["cocoa", "coffee", "sugar"]);
  });

  it("honours cancellation and never consumes a newer guest cart after a delayed acknowledgement", async () => {
    const storage = fakeStorage();
    const first = createCartStore({ storage });
    const second = createCartStore({ storage });
    first.add("seat");
    const expected = first.getState();
    const request = new AbortController();
    request.abort();
    const discount = await first.mutate({ type: "setDiscountCode", code: "LATE", expected, signal: request.signal });
    assert.equal(discount.reason, "conflict");
    assert.equal(first.getState().discountCode, undefined);
    const cleanup = await first.mutate({
      type: "replace", expected, cart: { lines: [], updatedAt: expected.updatedAt },
      beforeCommit: async () => {
        second.add("edition");
        return true;
      }
    });
    assert.equal(cleanup.reason, "conflict");
    assert.deepEqual(first.getState().lines.map(({ slug }) => slug), ["seat", "edition"]);
    assert.deepEqual(createCartStore({ storage }).getState(), first.getState());
  });

  it("retries failed reads, writes and ambiguous verification without duplicating the addition", async () => {
    const storage = fakeStorage();
    const a = createCartStore({ storage });
    a.add("first");
    const get = storage.getItem;
    storage.getItem = () => { throw new Error("read denied"); };
    const b = createCartStore({ storage });
    assert.equal(b.getPersistence(), "temporary");
    b.add("later");
    storage.getItem = get;
    assert.ok((await b.retrySave()).ok);
    assert.equal(b.getState().lines.length, 2);
    const write = storage.setItem;
    storage.setItem = (key, value) => {
      write(key, value);
      storage.getItem = () => { throw new Error("lost acknowledgement"); };
    };
    b.add("later");
    assert.equal(b.getPersistence(), "temporary");
    storage.getItem = get;
    storage.setItem = write;
    assert.ok((await b.retrySave()).ok);
    assert.ok((await b.retrySave()).ok);
    assert.equal(createCartStore({ storage }).getState().lines[1].quantity, 2);
    storage.setItem = () => { throw new Error("quota"); };
    const expected = b.getState();
    assert.equal((await b.mutate({ type: "replace", expected, cart: { ...expected, lines: [] } })).reason, "temporary");
    assert.deepEqual(b.getState(), expected);
  });

  it("requires review instead of doubling an unverified add after its history expires", async () => {
    const storage = fakeStorage();
    const first = createCartStore({ storage });
    const read = storage.getItem;
    const write = storage.setItem;
    storage.setItem = (key, value) => {
      write(key, value);
      storage.getItem = () => { throw new Error("readback denied"); };
    };
    first.add("service");
    assert.equal(first.getPersistence(), "temporary");
    storage.getItem = read;
    storage.setItem = write;
    const second = createCartStore({ storage });
    for (let i = 1; i <= 32; i++) second.setQuantity("other", i);
    assert.equal((await first.retrySave()).reason, "conflict");
    assert.equal(first.getPersistence(), "conflict");
    assert.deepEqual(createCartStore({ storage }).getState(), second.getState());
    assert.ok((await first.retrySave()).ok);
    assert.equal(first.getState().lines[0].quantity, 1);
    assert.equal(first.getState().lines[1].quantity, 32);
  });
});
