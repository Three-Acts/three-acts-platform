import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { ApiRequestError, createApiClient } from "./api-client.js";

test("scoped transport sends normalised headers and rejects a broken response envelope", async () => {
  const server = createServer((request, response) => {
    response.setHeader("Content-Type", "application/json");
    response.end(request.url === "/api/broken"
      ? "null"
      : JSON.stringify({ ok: true, data: request.headers }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert(address && typeof address === "object");
    const client = createApiClient({
      baseUrl: `http://127.0.0.1:${address.port}/api`,
      workspace: "acme",
      site: "store",
      getAuthToken: () => "fixture-session"
    });
    const headers = await client.apiFetch<Record<string, string>>("/headers", {
      headers: new Headers({ "X-Workspace": "other", "X-Request-Test": "included" })
    });
    assert.equal(headers["x-workspace"], "acme");
    assert.equal(headers["x-site"], "store");
    assert.equal(headers["x-request-test"], "included");
    assert.equal(headers.authorization, "Bearer fixture-session");
    await assert.rejects(client.apiFetch("/broken"),
      (error) => error instanceof ApiRequestError && error.kind === "unreadable");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("API endpoints require HTTPS or local loopback and route paths stay under the configured base", async () => {
  assert.throws(() => createApiClient({ baseUrl: "http://api.example.com/api" }), /HTTPS API URL/);
  assert.throws(() => createApiClient({ baseUrl: "https://user:password@api.example.com/api" }), /HTTPS API URL/);
  assert.throws(() => createApiClient({ baseUrl: "/.//api.example.com" }));

  const client = createApiClient();
  assert.equal(client.apiUrl("/health"), "/api/health");
  assert.throws(() => client.apiUrl("/%2e%2e/admin"), /relative/);

  const main = createApiClient({ workspace: "acme", fetch: async (_url, init) => {
    const headers = new Headers(init?.headers);
    return Response.json({ ok: true, data: headers.get("X-Site") });
  } });
  assert.equal(await main.apiFetch("/health", { headers: { "X-Site": "unconfigured" } }), null);
});

test("deadline covers a streamed body and caller cancellation has its own error", async () => {
  const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "application/json");
    response.write('{"ok":true,');
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert(address && typeof address === "object");
    const client = createApiClient({ baseUrl: `http://127.0.0.1:${address.port}/api`, timeoutMs: 500 });
    await assert.rejects(client.apiFetch("/stalled"), (error: unknown) =>
      error instanceof ApiRequestError && error.kind === "timeout");
    const controller = new AbortController();
    controller.abort("caller cancelled");
    await assert.rejects(client.apiFetch("/stalled", { signal: controller.signal }), (error: unknown) =>
      error instanceof ApiRequestError && error.kind === "aborted");
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("a reply that isn't the API's reads plainly to a visitor and keeps the detail for logs", async () => {
  for (const [reply, detail] of [
    [new Response("<h1>Bad gateway</h1>", { status: 502 }), "The API returned an unreadable response (502)."],
    [Response.json({ hello: true }), "The API returned an invalid response envelope (200)."]
  ] as const) {
    const client = createApiClient({ fetch: async () => reply });
    await assert.rejects(client.apiFetch("/health"), (error: ApiRequestError) => {
      assert.equal(error.kind, "unreadable");
      assert.equal(error.code, "unreadable_response");
      assert.equal(error.status, reply.status);
      assert.equal(error.message, "The server sent a reply we couldn’t read. Try again in a moment.");
      assert.equal((error.cause as Error).message, detail);
      return true;
    });
  }
});
