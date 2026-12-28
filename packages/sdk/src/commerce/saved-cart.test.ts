import assert from "node:assert/strict";
import test from "node:test";
import type { ApiFetch } from "../auth/client.js";
import { createSessionStore } from "../auth/session-store.js";
import { ApiRequestError } from "../transport/api-client.js";
import type { SavedCart, SavedCartRequest, SavedCartResponse } from "./api-contract.js";
import { createCartStore, type KeyValueStorage } from "./cart-store.js";
import { createSavedCart } from "./saved-cart.js";

function auth(id: string) {
  return { token: id, user: { id, scope: "shop" as const, email: id + "@example.test", name: id }, expiresAt: "2099-01-01T00:00:00Z" };
}

function setup(storage: KeyValueStorage | null = null) {
  const guest = createCartStore({ storage });
  const session = createSessionStore({ storage: null });
  let saved: SavedCart = {
    cart: { lines: [{ slug: "book", quantity: 1 }], discountCode: "MEMBER", updatedAt: "2026-12-10T12:00:00Z" },
    revision: 1, lineRevisions: { book: "first" }
  };
  let combined = false;
  const hooks: Record<"before" | "after", (action?: string) => Promise<void>> = {
    async before() {},
    async after() {}
  };

  const apiFetch: ApiFetch = async <T>(path: string, init?: RequestInit) => {
    assert.equal(path, "/shop/cart");
    const input: SavedCartRequest | undefined = init?.body ? JSON.parse(String(init.body)) : undefined;
    await hooks.before(input?.action);
    init?.signal?.throwIfAborted();
    const result: SavedCartResponse = { saved };
    if (input?.action === "save") {
      if (input.revision !== saved.revision) throw new ApiRequestError("api", "cart_changed", "Conflict", 409);
      saved = result.saved = { ...input.snapshot, revision: saved.revision + 1 };
    } else if (input?.action === "preview") {
      if (combined) result.combined = true;
      else result.preview = { id: "plan", items: [], omittedCodes: [] };
    } else if (input?.action === "combine") {
      assert.equal(input.previewId, "plan");
      assert.equal(combined, false, "combine runs once");
      combined = result.combined = true;
      saved = result.saved = {
        cart: { lines: [{ slug: "book", quantity: 2 }], updatedAt: "2026-12-11T12:00:00Z" },
        revision: 2, lineRevisions: { book: "combined" }
      };
    }
    await hooks.after(input?.action);
    return result as T;
  };
  const start = () => createSavedCart({ guest, session, scope: "test", apiFetchFor: () => apiFetch });
  return { session, guest, hooks, start, read: () => saved };
}

test("keeping separate restores the guest only on sign-out, combining leaves an empty shared browser", async () => {
  const { session, guest, start, read } = setup();
  const sync = start();
  guest.add("book");
  guest.setDiscountCode("DEVICE");
  session.set(auth("a"));
  assert.equal(await sync.ready(), false);
  assert.equal(sync.getStatus().state, "review");
  assert.equal((await sync.store.mutate({ type: "clear" })).ok, false);
  assert.equal(read().revision, 1);
  sync.keepSeparate();
  assert.equal(sync.store.getState().discountCode, "MEMBER");
  assert.equal(sync.store.getLineRevision("book"), "first");
  session.set(null);
  assert.equal(sync.store.getState().discountCode, "DEVICE");
  session.set(auth("a")); // A rapid re-login can receive the same token.
  await sync.ready();
  await Promise.all([sync.combine(), sync.combine()]);
  assert.equal(sync.store.getState().lines[0].quantity, 2);
  assert.equal(sync.store.getLineRevision("book"), "combined");
  session.set(null);
  assert.deepEqual(sync.store.getState().lines, []);
  assert.equal(sync.store.getState().discountCode, undefined);
  sync.dispose();
});

test("lost acknowledgement followed by reload and failed local cleanup never repeats the combine", async () => {
  let raw: string | null = null;
  let full = false;
  const { session, guest, hooks, start, read } = setup({
    getItem: () => raw, removeItem() { raw = null; },
    setItem(_, value) { if (full) throw Error("full"); raw = value; }
  });
  guest.add("book");
  session.set(auth("a"));
  const first = start();
  await first.ready();
  hooks.after = async (action) => { if (action === "combine") throw new Error("lost"); };
  await first.combine();
  assert.equal(first.getStatus().state, "load-error");
  assert.equal(guest.getState().lines.length, 1);
  first.dispose();
  full = true;
  const second = start();
  await second.ready();
  assert.equal(second.getStatus().state, "cleanup-error");
  assert.equal(guest.getState().lines.length, 1);
  full = false;
  await second.retry();
  assert.equal(second.getStatus().state, "ready");
  assert.deepEqual(guest.getState().lines, []);
  assert.equal(read().revision, 2);
  second.dispose();
});

test("a newer device cart survives a late merge response without being silently consumed", async () => {
  const { session, guest, hooks, start } = setup();
  guest.add("book");
  session.set(auth("a"));
  const sync = start();
  await sync.ready();
  hooks.after = async (action) => { if (action === "combine") guest.add("new"); };
  await sync.combine();
  assert.equal(sync.getStatus().state, "cleanup-error");
  assert.deepEqual(guest.getState().lines.map(({ slug }) => slug), ["book", "new"]);
  sync.dispose();
});

test("edits on different devices rebase once, competing edits retain both choices", async () => {
  const { start, session, read } = setup();
  session.set(auth("a"));
  const first = start(), second = start();
  await Promise.all([first.ready(), second.ready()]);
  first.store.add("album");
  await first.flush();
  second.store.add("pencil");
  assert.equal(await second.flush(), true);
  assert.deepEqual(read().cart.lines.map(({ slug }) => slug), ["book", "album", "pencil"]);
  first.store.setQuantity("book", 2);
  assert.equal(await first.flush(), true);
  second.store.setQuantity("book", 3);
  assert.equal(await second.flush(), false);
  assert.equal(second.getStatus().state, "conflict");
  assert.equal(second.store.getState().lines[0].quantity, 3);
  assert.equal(read().cart.lines[0].quantity, 2);
  second.resolve(true);
  assert.equal(await second.flush(), true);
  assert.equal(read().cart.lines[0].quantity, 3);
  first.dispose();
  second.dispose();
});

test("saved edits survive a lost response, late resolution after sign-out cannot reveal them", async () => {
  const { start, session, hooks, read } = setup();
  session.set(auth("a"));
  const sync = start();
  await sync.ready();
  hooks.after = async (action) => { if (action === "save") throw Error("lost"); };
  sync.store.add("album");
  assert.equal(await sync.flush(), false);
  assert.equal(sync.getStatus().state, "save-error");
  assert.equal((await sync.retry()).ok, true);
  assert.equal(read().revision, 2);
  hooks.after = async () => { session.set(null); };
  await sync.refresh();
  assert.deepEqual(sync.store.getState().lines, []);
  assert.equal(sync.store.getState().discountCode, undefined);
  sync.dispose();
});

test("a changed account invalidates delayed work and a disabled endpoint retains browser behavior", async () => {
  const { start, session, hooks, guest } = setup();
  guest.add("device");
  let finish!: () => void;
  const paused = new Promise<void>((resolve) => { finish = resolve; });
  hooks.before = () => paused;
  session.set(auth("a"));
  const sync = start();
  const previous = sync.ready();
  await new Promise((resolve) => setTimeout(resolve, 5));
  hooks.before = async () => { throw new ApiRequestError("api", "feature_disabled", "Disabled", 404); };
  session.set(auth("b"));
  await sync.ready();
  finish();
  await previous;
  assert.equal(sync.store.getSaveTarget(), "browser");
  assert.equal(sync.store.getState().lines[0].slug, "device");
  assert.equal(sync.getStatus().state, "ready");
  sync.dispose();
});

test("refresh keeps a filled cart stable through a temporary outage but drops an expired member", async () => {
  const { start, session, hooks } = setup();
  session.set(auth("a"));
  const sync = start();
  await sync.ready();
  const cart = sync.store.getState();
  await sync.refresh();
  assert.equal(sync.store.getState(), cart, "unchanged version does not invalidate active quote");
  hooks.before = async () => { throw new ApiRequestError("network", "network_error", "Offline"); };
  await sync.refresh();
  assert.equal(sync.getStatus().state, "ready");
  assert.equal(sync.store.getState(), cart);
  hooks.before = async () => { throw new ApiRequestError("api", "unauthorized", "Expired", 401); };
  await sync.refresh();
  assert.equal(session.getState(), null);
  assert.deepEqual(sync.store.getState().lines, []);
  assert.equal(sync.store.getState().discountCode, undefined);
  sync.dispose();
});

test("a sibling signs out during a slow write, detaching immediately while the issued snapshot saves exactly once", async () => {
  const { start, session, hooks, read } = setup();
  session.set(auth("a"));
  const sync = start();
  await sync.ready();
  let finish!: () => void;
  const paused = new Promise<void>((resolve) => { finish = resolve; });
  let calls = 0;
  hooks.before = async (action) => {
    if (action !== "save") return;
    calls++;
    await paused;
  };
  sync.store.setQuantity("book", 4);
  const write = sync.flush();
  assert.equal(sync.getStatus().state, "saving");
  session.set(null);
  assert.deepEqual(sync.store.getState().lines, []);
  assert.equal(sync.store.getState().discountCode, undefined);
  finish();
  await write;
  assert.equal(calls, 1);
  assert.equal(read().cart.lines[0].quantity, 4);
  assert.deepEqual(sync.store.getState().lines, []);
  session.set(auth("a"));
  assert.equal(await sync.ready(), true);
  assert.equal(sync.store.getState().lines[0].quantity, 4);
  sync.dispose();
});

test("51 pre-upgrade guest lines remain repairable without a rejected preview or blocked member recovery", async () => {
  const lines = Array.from({ length: 51 }, (_, i) => ({ slug: "item-" + i, quantity: 1 }));
  let raw = JSON.stringify({ version: 1, lines, updatedAt: "2026-10-18T12:00:00Z", discountCode: "GUEST" });
  const { start, session, hooks } = setup({
    getItem: () => raw, setItem(_, value) { raw = value; }, removeItem() { raw = ""; }
  });
  session.set(auth("a"));
  const requests: (string | undefined)[] = [];
  hooks.before = async (action) => { requests.push(action); };
  const sync = start();
  assert.equal(await sync.ready(), true);
  assert.deepEqual(sync.getStatus(), { state: "guest-limit", count: 51 });
  assert.equal(sync.store.getPersistence(), "saved");
  assert.equal(sync.store.getState().discountCode, "MEMBER");
  await sync.combine();
  assert.deepEqual(requests, [undefined], "only a member GET, never an oversized POST");
  sync.keepSeparate();
  assert.equal(sync.getStatus().state, "ready");
  assert.equal(await sync.flush(), true);
  session.set(null);
  assert.deepEqual(sync.store.getState().lines, lines);
  assert.equal(sync.store.getState().discountCode, "GUEST");
  await sync.store.mutate({ type: "remove", slug: "item-0" });
  session.set(auth("a"));
  assert.equal(await sync.ready(), false);
  assert.equal(sync.getStatus().state, "review");
  assert.deepEqual(requests, [undefined, "preview"]);
  sync.dispose();
});
