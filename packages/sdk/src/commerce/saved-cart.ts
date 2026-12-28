import type { ApiFetch } from "../auth/client.js";
import type { SessionStore } from "../auth/session-store.js";
import { ApiRequestError } from "../transport/api-client.js";
import { shopApiPaths, type CartMergePreview, type CartSnapshot, type SavedCart, type SavedCartRequest, type SavedCartResponse } from "./api-contract.js";
import { createCartStore, type CartMutationResult, type CartStore } from "./cart-store.js";
import { reconcile, snapshot } from "./cart-reconciliation.js";
import { MAX_CART_LINES } from "./models.js";

export type SavedCartStatus =
  | { state: "ready" | "loading" | "saving" | "load-error" | "save-error" | "cleanup-error" }
  | { state: "guest-limit"; count: number }
  | { state: "review" | "combining"; preview: CartMergePreview; changed?: boolean }
  | { state: "conflict"; latest: SavedCart; proposed: CartSnapshot };

export type SavedCartOptions = {
  guest: CartStore;
  session: SessionStore;
  apiFetchFor: (userId: string) => ApiFetch;
  /** Site-scoped key for update notifications and the decision to keep two carts separate. */
  scope: string;
};

type Member = {
  token: string;
  id: string;
  store: CartStore;
  apiFetch: ApiFetch;
  controller: AbortController;
  base?: SavedCart;
  loading?: Promise<void>;
  saving?: Promise<boolean>;
  generation: number;
  guest?: CartSnapshot;
  choice?: string;
};

const conflict = { ok: false, reason: "conflict" } as const;
const temporary = { ok: false, reason: "temporary" } as const;

async function choiceKey(token: string, guest: CartSnapshot) {
  if (!globalThis.crypto?.subtle) return undefined;
  const bytes = new TextEncoder().encode(JSON.stringify([token, guest]));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, "0")).join("");
}

/**
 * The guest store is never a cache for a member. Every session receives a fresh
 * memory store. Only a decision fingerprint and change signals cross browser tabs.
 */
export function createSavedCart(options: SavedCartOptions) {
  const { guest, session, scope } = options;
  const listeners = new Set<() => void>();
  const channel = typeof window !== "undefined" && typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel(scope) : undefined;
  let status: SavedCartStatus = { state: "ready" };
  let member: Member | undefined;
  let disabled = false;
  let separate: string | undefined;
  const active = () => member?.store ?? guest;
  const current = (owner: Member) => member === owner && session.getToken() === owner.token;
  const settled = () => status.state === "ready" || status.state === "guest-limit";
  const editable = () => settled() || status.state === "saving";

  function notify(next = status) {
    status = next;
    for (const listener of listeners) listener();
  }

  function request(owner: Member, body?: SavedCartRequest) {
    const payload = body && JSON.stringify(body);
    return owner.apiFetch<SavedCartResponse>(shopApiPaths.savedCart(), {
      // An issued save already carries this member's credentials. Let it finish
      // after sign-out (including in a sibling tab), ignoring any late response.
      signal: body?.action === "save" ? undefined : owner.controller.signal,
      ...(payload && { method: "POST", body: payload, keepalive: new TextEncoder().encode(payload).length < 65536 })
    });
  }

  function install(owner: Member, saved: SavedCart) {
    owner.base = saved;
    owner.store.replace(saved.cart, undefined, saved.lineRevisions);
  }

  function failed(owner: Member, error: unknown, state: "load-error" | "save-error") {
    if (!current(owner)) return;
    if (error instanceof ApiRequestError) {
      if (error.status === 401) {
        session.set(null);
        return;
      }
      if (error.status === 404 && !owner.base) {
        disabled = true;
        changeSession();
        return;
      }
    }
    notify({ state });
  }

  // Clear only the guest revision acknowledged by the server. The store also checks
  // the expected cart after the await, even without Web Locks.
  async function consume(owner: Member, device: CartSnapshot, preview?: CartMergePreview) {
    let committed: SavedCartResponse | undefined;
    const result = await guest.mutate({
      type: "replace", cart: { lines: [], updatedAt: new Date().toISOString() }, expected: device.cart,
      beforeCommit: async () => {
        if (!current(owner)) return false;
        if (!preview) return true;
        committed = await request(owner, { action: "combine", guest: device, previewId: preview.id });
        return current(owner) && !!committed.combined;
      }
    });
    if (!current(owner)) return;
    if (committed) install(owner, committed.saved);
    if (!result.ok) {
      notify({ state: "cleanup-error" });
      return;
    }
    owner.guest = undefined;
    notify({ state: "ready" });
    channel?.postMessage("changed");
  }

  async function restore(owner: Member, changed: boolean) {
    const generation = ++owner.generation;
    const valid = () => current(owner) && owner.generation === generation;
    const device = snapshot(guest);
    try {
      const populated = !!(device.cart.lines.length || device.cart.discountCode);
      const key = populated ? await choiceKey(owner.token, device) : undefined;
      if (!valid()) return;
      try { separate = localStorage.getItem(scope) ?? separate; } catch { /* memory only */ }
      const review = populated && (!key || key !== separate);
      // Older stores allowed unbounded distinct lines. Never truncate or repeatedly
      // submit an invalid preview. Leave the member cart usable for payment recovery.
      const oversized = review && device.cart.lines.length > MAX_CART_LINES;
      const result = await request(owner, review && !oversized ? { action: "preview", guest: device } : undefined);
      if (!valid()) return;
      if (owner.base?.revision !== result.saved.revision) install(owner, result.saved);
      owner.guest = review ? device : undefined;
      owner.choice = key;
      if (oversized) {
        notify({ state: "guest-limit", count: device.cart.lines.length });
      } else if (result.combined) {
        await consume(owner, device);
      } else if (result.preview) {
        notify({ state: "review", preview: result.preview, changed });
      } else {
        notify({ state: "ready" });
      }
    } catch (error) {
      if (!valid()) return;
      // A failed background refresh must not unmount a filled checkout form.
      if (owner.base && settled() && !(error instanceof ApiRequestError && error.status === 401)) return;
      failed(owner, error, "load-error");
    }
  }

  function refresh(changed = false) {
    const owner = member;
    if (!owner || !current(owner) || owner.saving || status.state === "combining" ||
        status.state === "save-error" || status.state === "conflict") return;
    if (!settled()) notify({ state: "loading" });
    owner.loading = restore(owner, changed);
    return owner.loading;
  }

  function changeSession() {
    const auth = disabled ? null : session.getState();
    if (member?.token === auth?.token) return;
    if (member) {
      // A second sign-in in the same second can reproduce a token. End the
      // keep-separate decision on sign-out without touching the guest cart.
      separate = undefined;
      try {
        if (localStorage.getItem(scope) === member.choice) localStorage.removeItem(scope);
      } catch { /* memory only */ }
    }
    member?.controller.abort();
    member = undefined;
    if (!auth || auth.user.scope !== "shop") {
      notify({ state: "ready" });
      return;
    }
    member = {
      token: auth.token, id: auth.user.id, store: createCartStore({ storage: null }),
      apiFetch: options.apiFetchFor(auth.user.id), controller: new AbortController(), generation: 0
    };
    notify({ state: "loading" });
    void refresh();
  }

  async function combine() {
    const owner = member;
    if (!owner?.guest || !current(owner) || status.state !== "review" || status.preview.blocked) return;
    const { preview } = status;
    notify({ state: "combining", preview });
    try {
      await consume(owner, owner.guest, preview);
    } catch (error) {
      if (!current(owner)) return;
      if (error instanceof ApiRequestError && error.status === 409) {
        notify({ state: "loading" });
        await refresh(true);
      } else failed(owner, error, "load-error");
    }
  }

  function keepSeparate() {
    const owner = member;
    if (!owner || !current(owner) || (status.state !== "review" && status.state !== "guest-limit")) return;
    ++owner.generation;
    separate = owner.choice;
    if (separate) {
      try { localStorage.setItem(scope, separate); } catch { /* memory only */ }
    }
    owner.guest = undefined;
    notify({ state: "ready" });
    channel?.postMessage("changed");
  }

  /** Coalesce rapid edits. On a stale revision rebase disjoint changes once.
   * A lost acknowledgement is equivalent to a cart with no remaining local changes. */
  async function persist(owner: Member): Promise<boolean> {
    let rebased = false;
    while (current(owner) && owner.base) {
      const sent = snapshot(owner.store);
      try {
        const response = await request(owner, { action: "save", revision: owner.base.revision, snapshot: sent });
        if (!current(owner)) return false;
        owner.base = response.saved;
        channel?.postMessage("changed");
        if (sent.cart !== owner.store.getState()) continue;
        notify({ state: "ready" });
        return true;
      } catch (error) {
        if (!current(owner)) return false;
        if (!(error instanceof ApiRequestError && error.status === 409)) throw error;
        const { saved } = await request(owner);
        if (!current(owner)) return false;
        const { proposed, changed, conflict } = reconcile(owner.base, snapshot(owner.store), saved);
        if (conflict || (changed && rebased)) {
          notify({ state: "conflict", latest: saved, proposed });
          return false;
        }
        install(owner, saved);
        if (!changed) {
          notify({ state: "ready" });
          return true;
        }
        owner.store.replace(proposed.cart, undefined, proposed.lineRevisions);
        rebased = true;
      }
    }
    return false;
  }

  function save(owner: Member): Promise<boolean> {
    ++owner.generation;
    notify({ state: "saving" });
    owner.saving ??= persist(owner).catch((error) => {
      failed(owner, error, "save-error");
      return false;
    }).finally(() => { owner.saving = undefined; });
    return owner.saving;
  }

  function resolve(useMine: boolean) {
    const owner = member;
    if (!owner || !current(owner) || status.state !== "conflict") return;
    const { latest, proposed } = status;
    if (useMine) {
      if (!owner.store.replace(proposed.cart, undefined, proposed.lineRevisions)) return;
      owner.base = latest;
      void save(owner);
    } else {
      install(owner, latest);
      notify({ state: "ready" });
    }
  }

  async function retry(): Promise<CartMutationResult> {
    const owner = member;
    if (!owner) return guest.retrySave();
    if (!current(owner) || status.state === "conflict") return conflict;
    if (status.state === "save-error") await save(owner);
    else await refresh();
    return settled() ? { ok: true } : temporary;
  }

  async function ready() {
    const owner = member;
    if (!owner) return true;
    await owner.loading;
    return disabled || (current(owner) && editable());
  }

  async function flush() {
    const owner = member;
    if (!owner) return guest.getPersistence() === "saved";
    await owner.saving;
    return current(owner) && settled();
  }

  function edit(fn: (store: CartStore) => void) {
    const owner = member;
    if (!owner) return fn(guest);
    if (!current(owner) || !editable()) return;
    const before = owner.store.getState();
    fn(owner.store);
    if (before !== owner.store.getState()) void save(owner);
  }

  const store: CartStore = {
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getState: () => active().getState(),
    getLineRevision: (slug) => active().getLineRevision(slug),
    getPrincipal: () => member?.id,
    getSaveTarget: () => member ? "member" : "browser",
    getPersistence: () => !member ? guest.getPersistence()
      : settled() ? "saved" : status.state === "conflict" ? "conflict" : "temporary",
    retrySave: retry,
    async mutate(mutation) {
      const owner = member;
      if (!owner) return guest.mutate(mutation);
      if (!current(owner) || !editable()) return conflict;
      ++owner.generation;
      const result = await owner.store.mutate(mutation);
      if (!current(owner)) return conflict;
      if (!result.ok) return result;
      return await save(owner) ? result : temporary;
    },
    replace(cart, expected, revisions) {
      let ok = false;
      edit((target) => { ok = target.replace(cart, expected, revisions); });
      return ok;
    },
    add: (...args) => edit((target) => target.add(...args)),
    remove: (slug) => edit((target) => target.remove(slug)),
    clear: () => edit((target) => target.clear()),
    setDiscountCode: (code) => edit((target) => target.setDiscountCode(code)),
    setQuantity: (...args) => edit((target) => target.setQuantity(...args))
  };

  const unsubscribe = session.subscribe(changeSession);
  const unsubscribeGuest = guest.subscribe(() => {
    if (!member) notify();
    else if (status.state === "review" || settled()) void refresh(true);
  });
  function revisit() {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    const previous = member;
    changeSession();
    if (previous === member) void refresh();
  }
  function resume(event: PageTransitionEvent) {
    if (event.persisted) revisit();
  }
  if (channel) channel.onmessage = revisit;
  if (typeof window !== "undefined") {
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", revisit);
  }
  changeSession();

  function dispose() {
    unsubscribe();
    unsubscribeGuest();
    member?.controller.abort();
    member = undefined;
    channel?.close();
    if (typeof window !== "undefined") {
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", revisit);
    }
  }
  return { store, getStatus: () => status, ready, flush, combine, keepSeparate, resolve, retry, refresh, dispose };
}
