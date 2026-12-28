import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createWebsiteClient } from "./index.js";

const login = (id: string) => ({
  token: "session-" + id, user: { id, scope: "shop" as const, email: id + "@example.test", name: id },
  expiresAt: "2099-01-01T00:00:00Z"
});
const item = { key: "club-meeting", value: { venue: "Studio" }, available: 2, version: 1 };
const input = { requestId: crypto.randomUUID(), quantity: 2 };
const success = (data: unknown) => Response.json({ ok: true, data });

function fixture(t: TestContext, respond: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return respond(url, init);
  });
  const client = createWebsiteClient({ workspace: "cedar", site: "courses", storage: null });
  return { ...client, calls };
}

test("private reads and live actions stay on the verified website and reject extra transport fields", async t => {
  const access = { roles: ["advanced", "beginner"], permissions: ["read"], suspended: false };
  const lesson = { key: "lesson:one.notes", content: { paragraph: "Welcome" } };
  const { session, membership, live, calls } = fixture(t, url => success(
    url.endsWith("access") ? access : url.includes("/resources/") ? lesson : item
  ));
  assert.deepEqual(await live.read(item.key), item);
  await assert.rejects(membership.access(), { status: 401 });
  await assert.rejects(membership.resource(lesson.key), { status: 401 });
  await assert.rejects(live.reserve(item.key, input), { status: 401 });
  session.set({ ...login("editor"), user: { ...login("editor").user, scope: "cms" } });
  await assert.rejects(live.read(item.key), { status: 401 });
  assert.equal(calls.length, 1);
  session.set(login("alex"));
  const extra = { signal: new AbortController().signal, method: "DELETE", headers: { "X-Site": "other" } };
  assert.deepEqual(await membership.access(extra), access);
  assert.deepEqual(await membership.resource(lesson.key, extra), lesson);
  await live.read(item.key, extra);
  await live.reserve(item.key, { ...input, ...extra }, extra);
  await live.reserve(item.key, input);
  await live.release(item.key, input);
  assert.deepEqual(calls.map(({ url }) => url), [
    "/api/site/live/club-meeting", "/api/auth/access", "/api/auth/resources/lesson%3Aone.notes",
    ...Array(4).fill("/api/site/live/club-meeting")
  ]);
  for (const [index, { init }] of calls.entries()) {
    const headers = new Headers(init.headers);
    assert.equal(headers.get("X-Workspace"), "cedar");
    assert.equal(headers.get("X-Site"), "courses");
    assert.equal(headers.get("Authorization"), index === 0 ? null : "Bearer session-alex");
    assert.equal(init.cache, "no-store");
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "error");
    assert.equal(init.method ?? "GET", index < 4 ? "GET" : "POST");
    if (index >= 4) assert.deepEqual(JSON.parse(String(init.body)), { ...input, action: index === 6 ? "release" : "reserve" });
  }
});

test("a verified identity is optional on access and never allowed on a suspension", async t => {
  const active = { roles: [], permissions: [], suspended: false, identityId: crypto.randomUUID() };
  const suspended = { roles: [], permissions: [], suspended: true };
  const replies = [active, suspended, { ...suspended, identityId: active.identityId }, { ...active, identityId: "bad" }];
  const { session, membership } = fixture(t, () => success(replies.shift()));
  session.set(login("alex"));
  assert.equal((await membership.access()).identityId, active.identityId);
  assert.deepEqual(await membership.access(), suspended);
  await assert.rejects(membership.access(), { kind: "unreadable" });
  await assert.rejects(membership.access(), { kind: "unreadable" });
});

test("mismatched or malformed snapshots fail closed, and untrusted keys or reservations never reach the API", async t => {
  const { session, membership, live, calls } = fixture(t, () => success({ key: "other", content: "private" }));
  session.set(login("owner"));
  for (const key of ["", "..", "../another", "a?b", "a#b", "%2f", "a".repeat(129)]) {
    await assert.rejects(membership.resource(key), TypeError);
    await assert.rejects(live.read(key), TypeError);
  }
  await assert.rejects(live.reserve(item.key, { ...input, requestId: "missing" }), TypeError);
  for (const quantity of [-1, 0, 0.1, 2147483648]) await assert.rejects(live.release(item.key, { ...input, quantity }), TypeError);
  assert.equal(calls.length, 0);
  await assert.rejects(membership.resource("one"), { kind: "unreadable" });
  await assert.rejects(membership.access(), { kind: "unreadable" });
  await assert.rejects(live.read(item.key), { kind: "unreadable" });
});

test("an in-flight response for a past account is discarded, and cancellation reaches the request", async t => {
  const reply = Promise.withResolvers<Response>();
  const { session, membership, live, calls } = fixture(t, () => reply.promise);
  session.set(login("first"));
  const pending = membership.resource("one");
  const controller = new AbortController();
  const stopped = live.read(item.key, { signal: controller.signal });
  await Promise.resolve();
  session.set(login("second"));
  controller.abort();
  reply.resolve(success({ key: "one", content: "Private" }));
  await assert.rejects(pending, { code: "session_changed" });
  await assert.rejects(stopped, { kind: "aborted" });
  assert.equal(calls[1].init.signal?.aborted, true);
  assert.equal(session.getToken(), login("second").token);
});

test("a refused permission or sold-out reservation does not sign a member out", async t => {
  const { session, membership, live } = fixture(t, url => Response.json(
    { ok: false, error: { code: "unavailable", message: "Unavailable." } }, { status: url.includes("/auth/") ? 403 : 409 }
  ));
  session.set(login("sam"));
  await assert.rejects(membership.resource("one"), { status: 403 });
  await assert.rejects(live.reserve(item.key, input), { status: 409 });
  assert.equal(session.getToken(), login("sam").token);
});
