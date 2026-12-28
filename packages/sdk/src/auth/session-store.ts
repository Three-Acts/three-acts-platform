import { websiteApiBase } from "../scope.js";
import type { Session } from "./models.js";

/**
 * The minimal `localStorage`-shaped surface this store needs, so tests (and
 * non-browser hosts) can inject an in-memory or custom implementation
 * instead of the real Web Storage API.
 */
export type KeyValueStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

export type SessionStore = {
  /** Returns a stable reference when nothing has changed (safe for
   *  `useSyncExternalStore`). Drops (and evicts) an expired session. */
  getState(): Session | null;
  subscribe(listener: () => void): () => void;
  set(session: Session | null): void;
  /** Shorthand for `getState()?.token ?? null`. */
  getToken(): string | null;
};

type PersistedSession = { version: 1; session: Session };

/** Allow a display-name refresh while a request is pending, never a new login. */
export function sameSession(current: Session | null, captured: Session | null): boolean {
  return !!current && !!captured && current.token === captured.token &&
    current.user.id === captured.user.id && current.user.scope === captured.user.scope &&
    current.user.customerId === captured.user.customerId && current.user.email === captured.user.email &&
    current.user.workspace === captured.user.workspace && current.user.site === captured.user.site;
}

export function clearRejectedSession(store: SessionStore, token: string) {
  if (store.getToken() === token) store.set(null);
}

/** A verified account response can update display data only for its own bearer. */
export function refreshAccountName(store: SessionStore, captured: Session | null, customer: { id: string; name: string }): boolean {
  const current = store.getState();
  if (!current || !sameSession(current, captured) || current.user.name !== captured?.user.name || current.user.scope !== "shop" ||
      current.user.customerId !== customer.id || typeof customer.name !== "string") return false;
  const name = customer.name || current.user.email;
  if (current.user.name !== name) store.set({ ...current, user: { ...current.user, name } });
  return true;
}

const DEFAULT_KEY = "three-acts:session:v1";

function isExpired(session: Session): boolean {
  const expiresAt = Date.parse(session.expiresAt);
  return !Number.isFinite(expiresAt) || expiresAt <= Date.now();
}

function parsePersisted(raw: string | null): Session | null {
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as Partial<PersistedSession> | null;

    const session = parsed?.session;
    if (parsed?.version !== 1 || typeof session?.token !== "string" || !session.token ||
        typeof session.expiresAt !== "string" || typeof session.user?.id !== "string" ||
        typeof session.user.email !== "string" || typeof session.user.name !== "string" ||
        (session.user.scope !== "shop" && session.user.scope !== "cms")) return null;
    return session;
  } catch {
    return null;
  }
}

/**
 * `localStorage` throws in some hosts (private browsing with storage
 * disabled, certain SSR shims) even when it exists on `globalThis`, so this
 * probes a write/remove before trusting it and falls back to `null`
 * (in-memory mode) otherwise.
 */
function resolveDefaultStorage(): KeyValueStorage | null {
  if (typeof window === "undefined") return null;

  try {
    const storage = window.localStorage;
    if (!storage) return null;

    const probeKey = "__three_acts_auth_probe__";
    storage.setItem(probeKey, "1");
    storage.removeItem(probeKey);
    return storage;
  } catch {
    return null;
  }
}

/**
 * Storage-agnostic client-side session store, mirroring the cart store's
 * pattern (`@three-acts/ecommerce`'s `createCartStore`): persists to
 * `localStorage` under `three-acts:session:v1` when available, otherwise
 * keeps state in memory for the life of the store. Listens for the
 * `storage` event so every tab/island sharing the same storage backend
 * observes sign-in/sign-out immediately.
 */
export function createSessionStore(options: { storage?: KeyValueStorage | null; key?: string } = {}): SessionStore {
  const key = options.key ?? DEFAULT_KEY;
  let storage = options.storage === undefined ? resolveDefaultStorage() : options.storage;

  let memoryState: Session | null = null;
  let cachedRaw: string | null | undefined; // undefined = not yet read
  let cachedState: Session | null = null;
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  function schedule() {
    clearTimeout(timer);
    timer = undefined;
    if (!listeners.size || !memoryState) return;
    const delay = Math.max(0, Date.parse(memoryState.expiresAt) - Date.now());
    timer = setTimeout(refresh, Math.min(delay, 2_147_483_647));
    if (typeof timer === "object") timer.unref?.();
  }

  function notify() {
    schedule();
    for (const listener of listeners) listener();
  }

  function getState(): Session | null {
    const previous = memoryState;
    if (storage) {
      try {
        const raw = storage.getItem(key);
        if (raw !== cachedRaw) {
          cachedRaw = raw;
          cachedState = parsePersisted(raw);
        }
        memoryState = cachedState;
      } catch {
        storage = null;
      }
    }
    if (memoryState && isExpired(memoryState)) {
      set(null);
    } else if (previous !== memoryState && listeners.size) {
      // A synchronous read can see another tab's replacement before its
      // storage event arrives. The event then observes the same snapshot.
      notify();
    }
    return memoryState;
  }

  function set(session: Session | null): void {
    if (session && isExpired(session)) session = null;
    memoryState = session;
    if (storage) {
      try {
        const raw = session ? JSON.stringify({ version: 1, session } satisfies PersistedSession) : null;
        if (raw === null) storage.removeItem(key);
        else storage.setItem(key, raw);
        cachedRaw = raw;
        cachedState = session;
      } catch {
        storage = null;
      }
    }

    notify();
  }

  function getToken(): string | null {
    return getState()?.token ?? null;
  }

  function subscribe(listener: () => void): () => void {
    if (!listeners.size) {
      getState();
      if (typeof window !== "undefined") {
        if (storage) window.addEventListener("storage", onStorage);
        window.addEventListener("pageshow", refresh);
        window.addEventListener("visibilitychange", refresh);
      }
    }
    listeners.add(listener);
    if (listeners.size === 1) schedule();
    return () => {
      listeners.delete(listener);
      if (!listeners.size) clearTimeout(timer);
      if (listeners.size === 0 && typeof window !== "undefined") {
        window.removeEventListener("storage", onStorage);
        window.removeEventListener("pageshow", refresh);
        window.removeEventListener("visibilitychange", refresh);
      }
    };
  }

  // Cross-tab/cross-island sync: another consumer of the same storage
  // backend (e.g. another browser tab) changed the session. Node (tests,
  // SSR) has no `addEventListener` global, so this is a no-op there.
  function onStorage(event: StorageEvent): void {
    if (event.key !== key && event.key !== null) return;
    refresh();
  }

  function refresh() {
    getState();
    schedule();
  }

  return { getState, subscribe, set, getToken };
}

const browserSessions = new Map<string, SessionStore>();

/** Shared by standalone islands and full clients. Never reuse server request state. */
export function websiteSessionStore(options: { baseUrl?: string; workspace?: string; site?: string; storage?: KeyValueStorage | null }): SessionStore {
  const key = `${DEFAULT_KEY}:${websiteApiBase(options.baseUrl)}:${options.workspace ?? "default"}/${options.site ?? "main"}`;
  if (typeof window === "undefined" || options.storage !== undefined) return createSessionStore({ key, storage: options.storage });
  const existing = browserSessions.get(key);
  if (existing) return existing;
  const store = createSessionStore({ key });
  browserSessions.set(key, store);
  return store;
}
