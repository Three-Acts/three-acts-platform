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

  function notify() {
    for (const listener of listeners) listener();
  }

  function getState(): Session | null {
    if (storage) {
      try {
        const raw = storage.getItem(key);
        if (raw !== cachedRaw) {
          cachedRaw = raw;
          cachedState = parsePersisted(raw);
        }
        if (cachedState && isExpired(cachedState)) {
          cachedRaw = null;
          cachedState = null;
          storage.removeItem(key);
        }
        memoryState = cachedState;
      } catch {
        storage = null;
      }
    }
    if (memoryState && isExpired(memoryState)) memoryState = null;
    return memoryState;
  }

  function set(session: Session | null): void {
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
    if (storage && listeners.size === 0 && typeof window !== "undefined") {
      window.addEventListener("storage", onStorage);
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0 && typeof window !== "undefined") {
        window.removeEventListener("storage", onStorage);
      }
    };
  }

  // Cross-tab/cross-island sync: another consumer of the same storage
  // backend (e.g. another browser tab) changed the session. Node (tests,
  // SSR) has no `addEventListener` global, so this is a no-op there.
  function onStorage(event: StorageEvent): void {
    if (event.key !== key && event.key !== null) return;
    cachedRaw = undefined;
    notify();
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
