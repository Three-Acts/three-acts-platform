import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ApiRequestError, createApiClient } from "../transport/api-client.js";
import { authApiPaths } from "./api-contract.js";
import { createAuthClient, type ApiFetch } from "./client.js";
import type { Session } from "./models.js";
import { createSessionStore, refreshAccountName } from "./session-store.js";

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    token: "tok_abc",
    user: { id: "user_1", email: "amy@example.com", name: "Amy", scope: "shop", customerId: "c1" },
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    ...overrides
  };
}

describe("createAuthClient", () => {
  it("a concurrent display change cannot cancel sign-out, reset, or a negative restore", async () => {
    for (const operation of ["signOut", "resetPassword", "restore"] as const) {
      const store = createSessionStore({ storage: null });
      const session = makeSession();
      store.set(session);
      let complete!: () => void;
      const pending = new Promise<void>((resolve) => { complete = resolve; });
      const apiFetch = (async () => { await pending; return { user: null }; }) as ApiFetch;
      const client = createAuthClient({ apiFetch, store, scope: "shop" });
      const result = operation === "resetPassword" ? client.resetPassword("test", "new password") : client[operation]();
      // Sign-out has already cleared the device, so a late rename has nothing to update.
      assert.equal(refreshAccountName(store, session, { id: "c1", name: "Amy Doe" }), operation !== "signOut", operation);
      complete();
      await result;
      await pending;
      assert.equal(store.getState(), null, operation);
    }
  });
  it("signIn posts { ...credentials, scope }, stores the session, and returns the user", async () => {
    const session = makeSession();
    const calls: Array<{ path: string; init?: RequestInit }> = [];
    const apiFetch: ApiFetch = (async (path: `/${string}`, init?: RequestInit) => {
      calls.push({ path, init });
      return session;
    }) as ApiFetch;
    const store = createSessionStore();
    const client = createAuthClient({ apiFetch, store, scope: "shop" });

    const user = await client.signIn({ email: "amy@example.com", password: "hunter2" });

    assert.deepEqual(user, session.user);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.path, authApiPaths.signIn());
    assert.deepEqual(JSON.parse(calls[0]?.init?.body as string), {
      email: "amy@example.com",
      password: "hunter2",
      scope: "shop"
    });
    assert.deepEqual(store.getState(), session);
    assert.equal(client.getAccessToken(), session.token);
    assert.equal(client.getUser()?.email, "amy@example.com");
    assert.deepEqual(client.getSession(), session);
  });

  it("signUp posts the input (no scope) and stores the returned session", async () => {
    const session = makeSession({ user: { id: "user_2", email: "ben@example.com", name: "Ben", scope: "shop" } });
    let capturedBody: unknown;
    const apiFetch: ApiFetch = (async (path: `/${string}`, init?: RequestInit) => {
      assert.equal(path, authApiPaths.signUp());
      capturedBody = JSON.parse(init?.body as string);
      return session;
    }) as ApiFetch;
    const store = createSessionStore();
    const client = createAuthClient({ apiFetch, store, scope: "shop" });

    const user = await client.signUp({ name: "Ben", email: "ben@example.com", password: "s3cret!" });

    assert.deepEqual(user, session.user);
    assert.deepEqual(capturedBody, { name: "Ben", email: "ben@example.com", password: "s3cret!" });
    assert.deepEqual(store.getState(), session);
  });

  it("maps a 401 to a friendly incorrect-credentials message on signIn", async () => {
    const apiFetch: ApiFetch = (async () => {
      throw new ApiRequestError("api", "invalid_credentials", "Invalid credentials", 401);
    }) as ApiFetch;
    const store = createSessionStore();
    const client = createAuthClient({ apiFetch, store, scope: "shop" });

    await assert.rejects(client.signIn({ email: "amy@example.com", password: "wrong" }), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal((error as Error).message, "Incorrect email or password.");
      return true;
    });
    assert.equal(store.getState(), null);
  });

  it("maps a 409 to a friendly account-exists message on signUp", async () => {
    const apiFetch: ApiFetch = (async () => {
      throw new ApiRequestError("api", "conflict", "Email already registered", 409);
    }) as ApiFetch;
    const store = createSessionStore();
    const client = createAuthClient({ apiFetch, store, scope: "shop" });

    await assert.rejects(client.signUp({ name: "Ben", email: "ben@example.com", password: "x" }), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal((error as Error).message, "An account with this email already exists.");
      return true;
    });
  });

  it("falls back to the API's own message for other errors", async () => {
    const apiFetch: ApiFetch = (async () => {
      throw new ApiRequestError("api", "server_error", "Something broke upstream", 500);
    }) as ApiFetch;
    const store = createSessionStore();
    const client = createAuthClient({ apiFetch, store, scope: "shop" });

    await assert.rejects(client.signIn({ email: "amy@example.com", password: "x" }), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal((error as Error).message, "Something broke upstream");
      return true;
    });
  });

  it("signOut posts to the sign-out path and clears the store even when the network call fails", async () => {
    const store = createSessionStore();
    store.set(makeSession());
    const apiFetch: ApiFetch = (async () => {
      throw new Error("network down");
    }) as ApiFetch;
    const client = createAuthClient({ apiFetch, store, scope: "shop" });

    await client.signOut();

    assert.equal(store.getState(), null);
  });

  it("signOut posts to authApiPaths.signOut()", async () => {
    const store = createSessionStore();
    store.set(makeSession());
    const calls: string[] = [];
    const apiFetch: ApiFetch = (async (path: `/${string}`) => {
      calls.push(path);
      return undefined;
    }) as ApiFetch;
    const client = createAuthClient({ apiFetch, store, scope: "shop" });

    await client.signOut();

    assert.deepEqual(calls, [authApiPaths.signOut()]);
    assert.equal(store.getState(), null);
  });

  it("signOut clears the device at once and still sends the old bearer", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const store = createSessionStore({ storage: null });
    store.set(makeSession());
    const sent: { bearer: string | null; keepalive?: boolean }[] = [];
    const { apiFetch } = createApiClient({
      getAuthToken: store.getToken,
      fetch: (_url, init) => {
        sent.push({ bearer: new Headers(init?.headers).get("Authorization"), keepalive: init?.keepalive });
        return new Promise<Response>(() => {});
      }
    });
    let done = false;
    const signingOut = createAuthClient({ apiFetch, store, scope: "shop" }).signOut().then(() => { done = true; });

    assert.equal(store.getState(), null);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(sent, [{ bearer: "Bearer tok_abc", keepalive: true }]);
    assert.equal(done, false);
    // A hung network must not hold the caller for the whole request deadline.
    t.mock.timers.tick(2_000);
    await signingOut;
    t.mock.timers.tick(20_000);
  });

  it("signOut sends the captured bearer through a transport that reads the session late", async () => {
    const store = createSessionStore({ storage: null });
    store.set(makeSession());
    let headers: Headers | undefined;
    const apiFetch = (async (_path, init) => {
      await Promise.resolve();
      headers = new Headers(init?.headers);
      return { ok: true };
    }) as ApiFetch;
    await createAuthClient({ apiFetch, store, scope: "shop" }).signOut();
    assert.equal(headers?.get("Authorization"), "Bearer tok_abc");
  });

  it("a late sign-out reply leaves a newer sign-in in place, in this tab or another", async () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); }
    };
    for (const otherTab of [false, true]) {
      const store = createSessionStore({ storage });
      store.set(makeSession());
      let reject!: (error: Error) => void;
      const apiFetch = (() => new Promise((_resolve, fail) => { reject = fail; })) as ApiFetch;
      const signingOut = createAuthClient({ apiFetch, store, scope: "shop" }).signOut();
      const newer = otherTab ? createSessionStore({ storage }) : store;
      assert.equal(newer.getState(), null);
      newer.set(makeSession({ token: "newer" }));
      reject(new Error("late"));
      await signingOut;
      assert.equal(store.getToken(), "newer", String(otherTab));
    }
  });

  it("keeps the technical cause on a sign-in that could not reach the server", async () => {
    const failure = new TypeError("fetch failed");
    const { apiFetch } = createApiClient({ fetch: () => Promise.reject(failure) });
    const client = createAuthClient({ apiFetch, store: createSessionStore({ storage: null }), scope: "shop" });
    await assert.rejects(client.signIn({ email: "amy@example.com", password: "x" }), {
      kind: "network", code: "network_error", cause: failure,
      message: "We couldn’t reach the server. Check your connection and try again."
    });
  });

  it("restore() returns the cached user immediately without waiting on the network", async () => {
    const session = makeSession();
    const store = createSessionStore();
    store.set(session);

    // Never resolves within the test; restore() must not wait on it.
    const apiFetch: ApiFetch = (() => new Promise(() => {})) as ApiFetch;
    const client = createAuthClient({ apiFetch, store, scope: "shop" });

    const user = await client.restore();
    assert.deepEqual(user, session.user);
  });

  it("restore() revalidates via GET authApiPaths.session() and clears the store if the API says user: null", async () => {
    const session = makeSession();
    const store = createSessionStore();
    store.set(session);

    const apiFetch: ApiFetch = (async (path: `/${string}`, init?: RequestInit) => {
      assert.equal(path, authApiPaths.session());
      assert.equal(init?.method, "GET");
      return { user: null };
    }) as ApiFetch;
    const client = createAuthClient({ apiFetch, store, scope: "shop" });

    const user = await client.restore();
    assert.deepEqual(user, session.user);

    // Let the background revalidation's microtasks run.
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(store.getState(), null);
  });

  it("restore() returns null with no stored session and never calls the API", async () => {
    const store = createSessionStore();
    let calls = 0;
    const apiFetch: ApiFetch = (async () => {
      calls += 1;
      return { user: null };
    }) as ApiFetch;
    const client = createAuthClient({ apiFetch, store, scope: "shop" });

    const user = await client.restore();
    assert.equal(user, null);
    assert.equal(calls, 0);
  });

  it("restore() keeps the cached session when the background revalidation fails", async () => {
    const session = makeSession();
    const store = createSessionStore();
    store.set(session);

    const apiFetch: ApiFetch = (async () => {
      throw new Error("offline");
    }) as ApiFetch;
    const client = createAuthClient({ apiFetch, store, scope: "shop" });

    const user = await client.restore();
    assert.deepEqual(user, session.user);

    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(store.getState(), session);
  });

  it("coalesces concurrent restores and ignores a stale negative check for a replaced session", async () => {
    const store = createSessionStore({ storage: null });
    const old = makeSession();
    const replacement = makeSession({ token: "new-token" });
    store.set(old);
    let calls = 0;
    let complete!: (value: { user: null }) => void;
    const pending = new Promise<{ user: null }>((resolve) => { complete = resolve; });
    const apiFetch = (() => { calls += 1; return pending; }) as ApiFetch;
    const client = createAuthClient({ apiFetch, store, scope: "shop" });

    await Promise.all([client.restore(), client.restore(), client.restore()]);
    assert.equal(calls, 1);
    store.set(replacement);
    complete({ user: null });
    await pending;
    assert.equal(store.getState(), replacement);
  });

  it("subscribe forwards to the underlying store", () => {
    const store = createSessionStore();
    const apiFetch: ApiFetch = (async () => undefined) as ApiFetch;
    const client = createAuthClient({ apiFetch, store, scope: "shop" });
    let calls = 0;
    const unsubscribe = client.subscribe(() => {
      calls += 1;
    });

    store.set(makeSession());
    assert.equal(calls, 1);
    unsubscribe();
  });
});

it("preserves structured conflicts and consumes a password link without keeping the old session", async () => {
  const store = createSessionStore({ storage: null });
  store.set(makeSession());
  const apiFetch = (async (path, init) => {
    if (path === "/auth/password-reset") {
      assert.deepEqual(JSON.parse(String(init?.body)), { token: "link", password: "new-password" });
      return { updated: true };
    }
    throw new ApiRequestError("api", "project_shop_migration_required", "Contact support.", 409, { site: "portal" });
  }) as ApiFetch;
  const client = createAuthClient({ apiFetch, store, scope: "shop" });
  await assert.rejects(client.signIn({ email: "amy@example.com", password: "test" }), {
    code: "project_shop_migration_required", status: 409, message: "Contact support.", details: { site: "portal" }
  });
  await client.resetPassword("link", "new-password");
  assert.equal(client.getAccessToken(), null);
});
