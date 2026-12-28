import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test, { type TestContext } from "node:test";
import { createClient } from "@supabase/supabase-js";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { withApi } from "./http.js";

async function answer(t: TestContext, method: string, failure: unknown) {
  const logged = t.mock.method(console, "error", () => undefined);
  let status = 0;
  let body: { error?: { code: string; message: string } } = {};
  const response = {
    headersSent: false,
    setHeader() { return this; },
    status(code: number) { status = code; return this; },
    json(value: typeof body) { body = value; return this; }
  };
  await withApi([method], () => { throw failure; })(
    { method, headers: {}, query: {} } as unknown as VercelRequest, response as unknown as VercelResponse
  );
  const log = JSON.stringify(logged.mock.calls.map((call) => call.arguments as unknown[]));
  logged.mock.restore();
  return { status, ...body.error, log };
}

test("a database that doesn't answer is reported as unavailable, with what to do next", async (t) => {
  const silent = createServer(() => undefined).listen(0, "127.0.0.1");
  await new Promise((resolve) => silent.once("listening", resolve));
  t.after(() => { silent.closeAllConnections(); silent.close(); });
  const { error } = await createClient(`http://127.0.0.1:${(silent.address() as AddressInfo).port}`, "key", {
    auth: { persistSession: false, autoRefreshToken: false }, db: { timeout: 100 }
  }).from("articles").select();
  assert.ok(error);
  const read = await answer(t, "GET", error);
  assert.deepEqual([read.status, read.code], [503, "unavailable"]);
  assert.match(read.message!, /Try again shortly/);
  assert.match((await answer(t, "POST", error)).message!, /Check whether your change was saved/);
});

test("an answer from the gateway in front of the database counts as no answer, and a refused key doesn't", async (t) => {
  let reply = { status: 502, body: "<html><title>502 Bad Gateway</title></html>" };
  const gateway = createServer((_request, response) => response.writeHead(reply.status).end(reply.body)).listen(0, "127.0.0.1");
  await new Promise((resolve) => gateway.once("listening", resolve));
  t.after(() => { gateway.closeAllConnections(); gateway.close(); });
  const failure = async () => (await createClient(`http://127.0.0.1:${(gateway.address() as AddressInfo).port}`, "key", {
    auth: { persistSession: false, autoRefreshToken: false }
  }).from("articles").select().retry(false)).error;
  for (const body of [reply.body, "error code: 522", '{"message":"An invalid response was received from the upstream server"}']) {
    reply = { status: 502, body };
    const { status, code } = await answer(t, "GET", await failure());
    assert.deepEqual([status, code], [503, "unavailable"], body);
  }
  reply = { status: 401, body: '{"message":"Invalid API key","hint":"Double check your Supabase API key."}' };
  assert.equal((await answer(t, "GET", await failure())).status, 500);
});

test("the log says why the database didn't answer", async (t) => {
  const { error } = await createClient("http://127.0.0.1:1", "key", {
    auth: { persistSession: false, autoRefreshToken: false }
  }).from("articles").select().retry(false);
  assert.match((await answer(t, "GET", error)).log, /ECONNREFUSED|bad port/);
});

test("a refused row is logged by its reason, without the person's details", async (t) => {
  const refused = {
    code: "23514", message: 'new row for relation "reviews" violates check constraint "reviews_rating"',
    details: "Failing row contains (ada@example.com, private message).", hint: null
  };
  for (const failure of [refused, Object.assign(new Error(refused.message), refused)]) {
    const { status, code, message, log } = await answer(t, "POST", failure);
    assert.deepEqual([status, code, message], [500, "internal_server_error", "Unexpected API error."]);
    assert.match(log, /23514.*reviews_rating/);
    assert.doesNotMatch(log, /ada@example\.com|private message/);
  }
});
