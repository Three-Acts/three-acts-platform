import type { Cart } from "./models.js";
import {
  applyEdit, HISTORY_LENGTH, lineRevision, matches, parseCart,
  type CartMutation, type CartMutationResult, type Edit, type Snapshot
} from "./cart-mutations.js";

export type { CartMutation, CartMutationResult } from "./cart-mutations.js";
export type CartPersistence = "saved" | "temporary" | "conflict";

/** The minimal storage surface the cart store needs, satisfied by localStorage or a test double. */
export type KeyValueStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

export type CartStore = {
  getState(): Cart;
  subscribe(listener: () => void): () => void;
  getLineRevision(slug: string): string | undefined;
  getPersistence(): CartPersistence;
  getSaveTarget(): "browser" | "member";
  getPrincipal(): string | undefined;
  /** Browser controls use this path for serialized edits and explicit failure reporting. */
  mutate(mutation: CartMutation): Promise<CartMutationResult>;
  retrySave(): Promise<CartMutationResult>;
  /** Restore a known snapshot, e.g. from the signed-in member's saved cart. */
  replace(cart: Cart, expected?: Cart, lineRevisions?: Record<string, string>): boolean;
  add(slug: string, quantity?: number, maxQuantity?: number): void;
  setQuantity(slug: string, quantity: number): void;
  remove(slug: string): void;
  clear(): void;
  setDiscountCode(code: string | undefined): void;
};

export type CreateCartStoreOptions = {
  /** Pass null for an intentionally memory-only store with no browser synchronization. */
  storage?: KeyValueStorage | null;
  key?: string;
};

const CONFLICT = { ok: false, reason: "conflict" } as const;
const TEMPORARY = { ok: false, reason: "temporary" } as const;
const SAVED = { ok: true } as const;

function mutationId(): string {
  return globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
}

/**
 * Keep the v1 payload readable by existing clients. A bounded list of operation IDs
 * lets a tab detect a sibling write even if both writes passed immediate readback.
 * Only the originating tab retains the corresponding intents, never shopper data
 * or a previous cart in storage.
 */
export function createCartStore(options: CreateCartStoreOptions = {}): CartStore {
  const key = options.key ?? "three-acts:cart:v1";
  const memory = options.storage === null || (!options.storage && typeof window === "undefined");
  const listeners = new Set<() => void>();
  let snapshot = parseCart(null);
  let persistence: CartPersistence = "saved";
  let recent: Edit[] = [];
  let dirty: Edit[] = [];
  // A successful setItem whose readback failed may already include the whole batch.
  let unverified: { parent: string; id: string; count: number } | undefined;

  function read(): Snapshot | undefined {
    if (memory) return snapshot;
    try {
      return parseCart((options.storage ?? window.localStorage).getItem(key));
    } catch {
      return undefined;
    }
  }

  const initial = read();
  if (initial) snapshot = initial;
  else persistence = "temporary";

  function publish(next: Snapshot, status: CartPersistence) {
    if (persistence === status && snapshot.history.length === next.history.length &&
        snapshot.history.every((id, index) => id === next.history[index])) return;
    snapshot = next;
    persistence = status;
    for (const listener of listeners) listener();
  }

  function prepare(mutation: CartMutation, restoredRevisions?: Record<string, string>): Edit {
    // Retained edits must not keep a shopper session or a validation task alive.
    if (mutation.type === "replace") mutation = { ...mutation, beforeCommit: undefined };
    if (mutation.type === "setDiscountCode") mutation = { ...mutation, signal: undefined };
    return {
      mutation, id: mutationId(), parent: snapshot.history.at(-1)!,
      previousLine: "slug" in mutation ? lineRevision(snapshot, mutation.slug) : undefined,
      restoredRevisions
    };
  }

  // Rebase only changes whose parent is known. A remote removal following our
  // addition already contains its ID, so a late notification cannot resurrect it.
  function unsaved(latest: Snapshot): Edit[] {
    const seen = new Set(latest.history);
    const missing: Edit[] = [];
    for (const edit of recent) {
      if (!seen.has(edit.id) && seen.has(edit.parent)) {
        missing.push(edit);
        seen.add(edit.id);
      }
    }
    return [...missing, ...dirty.filter((edit) => !seen.has(edit.id))];
  }

  function commit(change?: Edit): CartMutationResult {
    if (persistence === "conflict") return CONFLICT;
    const latest = read();
    const replacement = change?.mutation.type === "replace";
    if (replacement && (!latest || dirty.length)) return TEMPORARY;
    if (latest && unverified) {
      if (latest.history.includes(unverified.id)) {
        dirty = dirty.slice(unverified.count);
      } else if (!latest.history.includes(unverified.parent)) {
        // Neither the write nor its parent can be located in the bounded history.
        // Replaying an add here could silently charge for a second unit.
        publish(snapshot, "conflict");
        return CONFLICT;
      }
      unverified = undefined;
    }
    const pending = latest ? unsaved(latest) : [];
    let next = latest ?? snapshot;
    for (const edit of pending) {
      const applied = applyEdit(next, edit);
      if (typeof applied === "string") {
        publish(snapshot, "conflict");
        return CONFLICT;
      }
      next = applied;
    }

    if (change) {
      const applied = applyEdit(next, change);
      if (typeof applied === "string") {
        if (!pending.length && latest) publish(latest, applied === "conflict" && !replacement && !memory ? "conflict" : "saved");
        return { ok: false, reason: applied };
      }
      next = applied;
      pending.push(change);
    }
    if (!latest) {
      if (change) dirty.push(change);
      publish(next, "temporary");
      return TEMPORARY;
    }
    if (pending.length && !memory) {
      try {
        (options.storage ?? window.localStorage).setItem(key, JSON.stringify({
          version: 1, ...next.cart, history: next.history, lineRevisions: next.lineRevisions
        }));
        const verified = read();
        if (!verified?.history.includes(next.history.at(-1)!)) {
          if (replacement) return verified ? CONFLICT : TEMPORARY;
          unverified = { parent: latest.history.at(-1)!, id: next.history.at(-1)!, count: pending.length };
          dirty = pending;
          publish(next, "temporary");
          return TEMPORARY;
        }
        next = verified;
      } catch {
        // A failed cleanup must never remove the lines the shopper needs to review.
        if (replacement) return TEMPORARY;
        dirty = pending;
        publish(next, "temporary");
        return TEMPORARY;
      }
      recent = [...recent.filter((edit) => !pending.includes(edit)), ...pending].slice(-HISTORY_LENGTH);
    }
    dirty = [];
    publish(next, "saved");
    return SAVED;
  }

  async function serialized(run: () => Promise<CartMutationResult>): Promise<CartMutationResult> {
    let entered = false;
    try {
      if (!memory && typeof navigator !== "undefined" && navigator.locks) {
        return await navigator.locks.request(key, () => {
          entered = true;
          return run();
        });
      }
    } catch (error) {
      // A privacy policy can deny Web Locks even when the API is present.
      if (entered) throw error;
    }
    return run();
  }

  if (!memory && typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("storage", (event: StorageEvent) => {
      if ((event.key !== key && event.key !== null) || persistence !== "saved") return;
      if (event.newValue === null) recent = [];
      void serialized(async () => persistence === "saved" ? commit() : TEMPORARY);
    });
  }

  return {
    getState: () => snapshot.cart,
    getPersistence: () => persistence,
    getLineRevision: (slug) => lineRevision(snapshot, slug),
    getSaveTarget: () => "browser",
    getPrincipal: () => undefined,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    mutate(mutation) {
      const edit = prepare(mutation);
      return serialized(async () => {
        if (mutation.type === "setDiscountCode" && mutation.signal?.aborted) return CONFLICT;
        if (mutation.type === "replace" && mutation.beforeCommit) {
          const latest = read();
          if (!latest || persistence !== "saved") return TEMPORARY;
          if (!matches(latest.cart, mutation.expected) || unsaved(latest).length) {
            commit();
            return CONFLICT;
          }
          if (!(await mutation.beforeCommit())) return CONFLICT;
        }
        return commit(edit);
      });
    },
    retrySave() {
      return serialized(async () => {
        if (persistence !== "conflict") return commit();
        // Only the explicit “Use saved cart” action discards a conflicting edit.
        const latest = read();
        if (!latest) return TEMPORARY;
        recent = [];
        dirty = [];
        unverified = undefined;
        publish(latest, "saved");
        return SAVED;
      });
    },
    replace(cart, expected = snapshot.cart, lineRevisions) {
      return commit(prepare({ type: "replace", cart, expected }, lineRevisions)).ok;
    },
    add(slug, quantity = 1, maxQuantity) {
      commit(prepare({ type: "add", slug, quantity, maxQuantity }));
    },
    setQuantity(slug, quantity) {
      commit(prepare({ type: "setQuantity", slug, quantity }));
    },
    remove(slug) {
      commit(prepare({ type: "remove", slug }));
    },
    clear() {
      commit(prepare({ type: "clear" }));
    },
    setDiscountCode(code) {
      commit(prepare({ type: "setDiscountCode", code }));
    }
  };
}
