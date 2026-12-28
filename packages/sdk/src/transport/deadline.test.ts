import assert from "node:assert/strict";
import { test } from "node:test";
import { getEventListeners } from "node:events";
import { setImmediate } from "node:timers/promises";
import { createServerApiClient } from "../server.js";
import { ApiRequestError, createApiClient } from "./api-client.js";

test("one server deadline ends an unfinished refresh before a write can leave", { timeout: 1500 }, async (t) => {
  const token = Promise.withResolvers<string>();
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ ok: true, data: null }));
  let refresh: AbortSignal | undefined;
  const api = createServerApiClient({
    workspace: "demo", baseUrl: "https://api.example.com/api", timeoutMs: 20,
    getAuthToken(signal) {
      refresh = signal;
      return token.promise;
    }
  });

  await assert.rejects(api.apiFetch("/orders", { method: "POST" }), (error) =>
    error instanceof ApiRequestError && error.kind === "timeout" && error.code === "timeout");
  assert.equal(refresh?.aborted, true);
  token.resolve("late");
  await setImmediate();
  assert.equal(fetch.mock.callCount(), 0);
});

test("a blocking getter cannot dispatch after the deadline, even before the timer gets a turn", async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const fetch = t.mock.fn(async () => Response.json({ ok: true, data: null }));
  const api = createApiClient({
    timeoutMs: 50,
    getAuthToken() {
      now += 150;
      return "too-late";
    },
    fetch
  });
  await assert.rejects(api.apiFetch("/orders", { method: "POST" }), { kind: "timeout" });
  assert.equal(fetch.mock.callCount(), 0);
});

test("a getter throwing after the deadline reports a timeout and never dispatches", async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const fetch = t.mock.fn(async () => Response.json({ ok: true, data: null }));
  let refresh: AbortSignal | undefined;
  const api = createApiClient({
    timeoutMs: 50,
    getAuthToken(signal) {
      refresh = signal;
      now += 150;
      throw new Error("late refresh failure");
    },
    fetch
  });
  await assert.rejects(api.apiFetch("/account"), { kind: "timeout", code: "timeout" });
  assert.equal(refresh?.aborted, true);
  assert.equal(fetch.mock.callCount(), 0);
});

test("an over-budget 401 cannot clear the session before the timer runs", async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const onUnauthorized = t.mock.fn();
  const api = createApiClient({
    timeoutMs: 50,
    getAuthToken: () => "current",
    onUnauthorized,
    fetch: async () => {
      const response = new Response(null, { status: 401 });
      response.json = async () => {
        now += 150;
        return { ok: false, error: { code: "unauthorized", message: "Sign in again." } };
      };
      return response;
    }
  });
  await assert.rejects(api.apiFetch("/account"), { kind: "timeout" });
  assert.equal(onUnauthorized.mock.callCount(), 0);
});

test("a cancelled token lookup never dispatches, including late rejection", { timeout: 1500 }, async () => {
  for (const finish of ["resolve", "reject"]) {
    const token = Promise.withResolvers<string>();
    const controller = new AbortController();
    let lookups = 0;
    let requests = 0;
    const api = createApiClient({
      getAuthToken() {
        lookups++;
        return token.promise;
      },
      fetch: async () => {
        requests++;
        return Response.json({ ok: true, data: null });
      }
    });
    const read = () => api.apiFetch("/orders", { signal: controller.signal });
    const pending = read();
    assert.equal(lookups, 1);
    controller.abort("left page");
    await assert.rejects(pending, { kind: "aborted" });
    await assert.rejects(read(), { kind: "aborted" });
    assert.equal(lookups, 1);
    if (finish === "resolve") token.resolve("late");
    else token.reject(new Error("late"));
    await setImmediate();
    assert.equal(requests, 0);
  }
});

test("supplier errors hide credentials and preserve explicit session guards", async () => {
  const guard = new ApiRequestError("api", "unauthorized", "Sign in again.", 401);
  const secret = new Error("private refresh details");
  const fetch = async () => { throw new Error("unexpected fetch"); };
  for (const getAuthToken of [() => { throw secret; }, () => Promise.reject(secret), () => "invalid\nprivate"]) {
    await assert.rejects(createApiClient({ getAuthToken, fetch }).apiFetch("/account"), (error) =>
      error instanceof ApiRequestError && error.kind === "token" && error.code === "token_unavailable" &&
      !error.message.includes("private") && error.status === undefined && error.details === undefined);
  }
  const api = createApiClient({
    getAuthToken: () => { throw guard; }, fetch,
    onUnauthorized: () => assert.fail("A local guard is not a rejected bearer")
  });
  await assert.rejects(api.apiFetch("/account"), (error) => error === guard);
});

test("the normal server getter retains scope, bearer and no-store policy", async (t) => {
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    assert.equal(headers.get("Authorization"), "Bearer fixture");
    assert.equal(headers.get("X-Workspace"), "demo");
    assert.equal(headers.get("X-Site"), "shop");
    assert.equal(init.cache, "no-store");
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "error");
    return Response.json({ ok: true, data: "ready" });
  });
  const api = createServerApiClient({
    workspace: "demo", site: "shop", baseUrl: "https://api.example.com/api", getAuthToken: () => "fixture"
  });
  assert.equal(await api.apiFetch("/orders"), "ready");
});

test("a caller signal works without AbortSignal.any and keeps the caller's reason", async (t) => {
  const any = Object.getOwnPropertyDescriptor(AbortSignal, "any")!;
  Reflect.deleteProperty(AbortSignal, "any"); // Safari before 17.4, Chrome before 116.
  t.after(() => Object.defineProperty(AbortSignal, "any", any));

  let seen: AbortSignal | undefined;
  let hang = false;
  const api = createApiClient({
    fetch: (_url, init) => {
      seen = init!.signal!;
      return hang ? new Promise<Response>(() => {}) : Promise.resolve(Response.json({ ok: true, data: "ready" }));
    }
  });

  const caller = new AbortController();
  assert.equal(await api.apiFetch("/health", { signal: caller.signal }), "ready");

  hang = true;
  const pending = api.apiFetch("/health", { signal: caller.signal });
  await setImmediate();
  const reason = new Error("left page");
  caller.abort(reason);
  await assert.rejects(pending, { kind: "aborted", code: "aborted" });
  assert.equal(seen?.reason, reason);

  seen = undefined;
  await assert.rejects(api.apiFetch("/health", { signal: caller.signal }), { kind: "aborted" });
  assert.equal(seen, undefined, "an already aborted signal never dispatches");

  const slow = createApiClient({ timeoutMs: 20, fetch: () => new Promise<Response>(() => {}) });
  await assert.rejects(slow.apiFetch("/health", { signal: new AbortController().signal }), { kind: "timeout", code: "timeout" });
});

test("settled requests leave no listeners on a long-lived caller signal", async () => {
  const { signal } = new AbortController();
  const outcomes = [
    () => Promise.resolve(Response.json({ ok: true, data: null })),
    () => Promise.resolve(Response.json({ ok: false, error: { code: "conflict", message: "No." } }, { status: 409 })),
    () => Promise.reject(new TypeError("offline")),
    () => new Promise<Response>(() => {})
  ];
  for (let index = 0; index < 40; index++) {
    const api = createApiClient({ timeoutMs: 5, fetch: outcomes[index % outcomes.length] });
    await api.apiFetch("/health", { signal }).catch(() => {});
  }
  assert.equal(getEventListeners(signal, "abort").length, 0);
});

test("network and timeout errors read plainly and keep the technical cause", async () => {
  const failure = new TypeError("fetch failed");
  const offline = createApiClient({ fetch: () => Promise.reject(failure) });
  await assert.rejects(offline.apiFetch("/health"), {
    kind: "network", code: "network_error", cause: failure,
    message: "We couldn’t reach the server. Check your connection and try again."
  });
  const slow = createApiClient({ timeoutMs: 20, fetch: () => new Promise<Response>(() => {}) });
  await assert.rejects(slow.apiFetch("/health"), (error) => {
    assert(error instanceof ApiRequestError && error.kind === "timeout" && error.code === "timeout");
    assert.equal(error.message, "The server took too long to respond. Check your connection and try again.");
    assert.match(String((error.cause as Error).message), /20ms/);
    return true;
  });
});
