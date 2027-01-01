import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { SAMPLE_PEOPLE, sampleAgency } from "../../domains/agency/sample.js";
import { signSessionToken } from "../../domains/auth/server/index.js";
import { dispatch } from "../../http/dispatch.js";
import { setAgencyStoreForTests } from "../agency/service.js";
import { MemoryAgencyStore } from "../agency/store.js";
import { issueSession } from "./sessions.js";

const SECRET = "fixture-auth-secret";
const REDIRECT = "http://127.0.0.1:4455/callback";
const { ama, daniel } = SAMPLE_PEOPLE;
const settings = { AUTH_SECRET: SECRET, AGENCY_STORE: "memory", CMS_ORIGIN: "http://localhost:5174" };
const earlier: Record<string, string | undefined> = {};
const server = createServer(dispatch);
let origin: string;

before(async () => {
  for (const [key, value] of Object.entries(settings)) { earlier[key] = process.env[key]; process.env[key] = value; }
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  for (const [key, value] of Object.entries(earlier)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  setAgencyStoreForTests(undefined);
  server.close();
});
beforeEach(() => setAgencyStoreForTests(new MemoryAgencyStore(sampleAgency())));

/** Either the API's envelope or plain OAuth JSON. */
type Body = Record<string, string> & { data: Record<string, string> };
type Person = { id: string; email: string; name: string };
const session = ({ id, email, name }: Person) => signSessionToken({ sub: id, email, name, scope: "cms", ttlSeconds: 600 }, SECRET).token;

async function send(path: string, init: { body?: unknown; form?: Record<string, string>; token?: string } = {}) {
  const response = await fetch(origin + path, {
    method: init.body || init.form ? "POST" : "GET",
    headers: { Accept: "application/json, text/event-stream", ...(init.token && { Authorization: `Bearer ${init.token}` }), ...(init.body ? { "Content-Type": "application/json" } : {}) },
    body: init.form ? new URLSearchParams(init.form) : init.body ? JSON.stringify(init.body) : undefined
  });
  return { status: response.status, headers: response.headers, body: await response.json() as Body };
}

async function start(over: Record<string, unknown> = {}) {
  const verifier = randomBytes(32).toString("base64url");
  const agent = (await send("/api/auth/mcp/register", { body: { client_name: "Codex", redirect_uris: [REDIRECT] } })).body;
  const request = {
    response_type: "code", client_id: agent.client_id as string, redirect_uri: REDIRECT, state: "kept", resource: `${origin}/api/mcp`,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", ...over
  };
  const approve = (token = session(ama), allow = true) => send("/api/auth/mcp/approval", { token, body: { ...request, allow } });
  const code = async (token?: string) => new URL((await approve(token)).body.data.redirect).searchParams.get("code")!;
  const exchange = (value: string, change: Record<string, string> = {}) => send("/api/auth/mcp/token", {
    form: { grant_type: "authorization_code", code: value, client_id: request.client_id, redirect_uri: request.redirect_uri, code_verifier: verifier, ...change }
  });
  const renew = (refresh: string, change: Record<string, string> = {}) => send("/api/auth/mcp/token", {
    form: { grant_type: "refresh_token", refresh_token: refresh, client_id: request.client_id, ...change }
  });
  return { request, approve, code, exchange, renew };
}

const mcp = (token?: string) => send("/api/mcp", { token, body: { jsonrpc: "2.0", id: 1, method: "tools/list" } });

test("an MCP client connects with only the address, and works as the person who approved it", async () => {
  let saved: OAuthTokens | undefined;
  let client: OAuthClientInformationMixed | undefined;
  let verifier = "";
  let opened: URL | undefined;
  const provider: OAuthClientProvider = {
    redirectUrl: REDIRECT, clientMetadata: { client_name: "Codex", redirect_uris: [REDIRECT] },
    clientInformation: () => client, saveClientInformation: (value) => { client = value; },
    tokens: () => saved, saveTokens: (value) => { saved = value; },
    redirectToAuthorization: (url) => { opened = url; },
    saveCodeVerifier: (value) => { verifier = value; }, codeVerifier: () => verifier
  };
  const address = new URL(`${origin}/api/mcp`);
  const first = new StreamableHTTPClientTransport(address, { authProvider: provider });
  await assert.rejects(new Client({ name: "agent", version: "1" }).connect(first));
  assert.equal(opened!.origin + opened!.pathname, "http://localhost:5174/connect");

  const asked = await send(`/api/auth/mcp/approval${opened!.search}`, { token: session(daniel) });
  assert.deepEqual(asked.body.data, { name: "Codex" });
  const answer = await send("/api/auth/mcp/approval", { token: session(daniel), body: { ...Object.fromEntries(opened!.searchParams), allow: true } });
  const back = new URL(answer.body.data.redirect);
  assert.equal(back.searchParams.get("iss"), origin);
  await first.finishAuth(back.searchParams.get("code")!);

  const agent = new Client({ name: "agent", version: "1" });
  await agent.connect(new StreamableHTTPClientTransport(address, { authProvider: provider }));
  const list = await agent.callTool({ name: "list_workspaces", arguments: {} }) as { content: { text: string }[] };
  assert.match(list.content[0].text, /cedar-house/);
  assert.doesNotMatch(list.content[0].text, /"role":"owner"/);
  const refused = await agent.callTool({ name: "list_team", arguments: {} }) as { isError: boolean; content: { text: string }[] };
  assert.equal(refused.isError, true);
  assert.equal(JSON.parse(refused.content[0].text).status, 404);
  await agent.close();
});

test("a refused MCP call says where to sign in", async () => {
  const where = `resource_metadata="${origin}/.well-known/oauth-protected-resource/api/mcp", scope="source"`;
  const none = await mcp();
  assert.equal(none.status, 401);
  assert.equal(none.headers.get("www-authenticate"), `Bearer ${where}`);
  const bad = await mcp("expired");
  assert.equal(bad.status, 401);
  assert.equal(bad.headers.get("www-authenticate"), `Bearer error="invalid_token", ${where}`);
  assert.equal((await mcp(session(ama))).status, 200, "a Source session still works");
});

test("an access token opens the MCP and nothing else", async () => {
  const { code, exchange } = await start();
  const { access_token: access, refresh_token: refresh, expires_in } = (await exchange(await code())).body;
  assert.equal(Number(expires_in), 3600);
  assert.equal((await mcp(access)).status, 200);
  assert.equal((await mcp(refresh)).status, 401);
  assert.equal((await send("/api/cms/workspaces", { token: access })).status, 401);
  assert.deepEqual((await send("/api/auth/session", { token: access })).body.data, { user: null });
  const second = await start();
  assert.equal((await second.approve(access)).status, 401, "an agent can't approve another one");
});

test("codes and renewals work once", async () => {
  const { code, exchange, renew } = await start();
  const one = await code();
  const first = (await exchange(one)).body;
  const second = (await renew(first.refresh_token)).body;
  assert.equal((await mcp(second.access_token)).status, 200);
  const copied = await renew(first.refresh_token);
  assert.equal(copied.status, 400);
  assert.equal(copied.body.error, "invalid_grant");
  assert.equal((await renew(second.refresh_token)).body.error, "invalid_grant", "a copy ends the connection for everyone");

  const two = await code();
  assert.equal((await exchange(two)).status, 200);
  assert.equal((await exchange(two)).body.error, "invalid_grant");
});

test("a code only works for the agent that asked, and a failed try doesn't spend it", async () => {
  const { code, exchange, renew } = await start();
  const value = await code();
  const other = (await send("/api/auth/mcp/register", { body: { client_name: "Other", redirect_uris: [REDIRECT] } })).body.client_id;
  const wrong: Record<string, string>[] = [{ code_verifier: "x".repeat(43) }, { redirect_uri: "http://127.0.0.1:1/callback" }, { client_id: other }, { code: `${value}x` }];
  for (const change of wrong) {
    assert.equal((await exchange(value, change)).body.error, "invalid_grant", JSON.stringify(change));
  }
  assert.equal((await exchange(value, { resource: "https://elsewhere.example/mcp" })).body.error, "invalid_target");
  const tokens = (await exchange(value)).body;
  assert.equal((await renew(tokens.refresh_token, { client_id: "other" })).body.error, "invalid_grant");
  assert.equal((await renew(tokens.access_token)).body.error, "invalid_grant");
  assert.equal((await renew(tokens.refresh_token)).status, 200);
});

test("signing out of Source ends the connection", async () => {
  const { code, exchange, renew } = await start();
  const token = session(ama);
  const tokens = (await exchange(await code(token))).body;
  assert.equal((await send("/api/auth/sign-out", { token, body: {} })).status, 200);
  assert.equal((await mcp(tokens.access_token)).status, 401);
  assert.equal((await renew(tokens.refresh_token)).body.error, "invalid_grant");
});

test("only safe addresses can receive an approval", async () => {
  const register = (...redirect_uris: string[]) => send("/api/auth/mcp/register", { body: { client_name: "A\u202e\n  name", redirect_uris } });
  for (const address of ["javascript://x/%0aalert(1)", "http://example.com/callback", "data:text/html,x", "https://a@example.com/", "https://example.com/#x", "nonsense"]) {
    assert.equal((await register(address)).body.error, "invalid_redirect_uri", address);
  }
  assert.equal((await register()).status, 400);
  const fine = await register("https://example.com/callback", "cursor://anysphere.cursor-mcp/oauth/callback");
  assert.equal(fine.status, 201);
  assert.equal(fine.body.client_name, "A name");

  const query = (values: Record<string, string>) => send(`/api/auth/mcp/approval?${new URLSearchParams(values)}`, { token: session(ama) });
  const { request } = await start();
  assert.equal((await query({ ...request, redirect_uri: "http://127.0.0.1:9999/callback" })).status, 200, "any free port");
  assert.deepEqual((await query({ ...request, client_id: fine.body.client_id, redirect_uri: "https://example.com/callback" })).body.data, { name: "A name", website: "example.com" });
  for (const change of [{ redirect_uri: "http://127.0.0.1:4455/other" }, { redirect_uri: "http://localhost:4455/callback" }, { redirect_uri: "https://example.com/callback" },
    { client_id: "made-up" }, { code_challenge_method: "plain" }, { code_challenge: "short" }, { response_type: "token" }, { resource: "https://elsewhere.example/mcp" }]) {
    assert.equal((await query({ ...request, ...change })).status, 422, JSON.stringify(change));
  }
});

test("a person can refuse, and must be signed in to decide", async () => {
  const { approve, request } = await start();
  const back = new URL((await approve(undefined, false)).body.data.redirect);
  assert.deepEqual(Object.fromEntries(back.searchParams), { error: "access_denied", state: "kept", iss: origin });
  assert.equal((await send("/api/auth/mcp/approval", { body: { ...request, allow: true } })).status, 401);
});

test("a Source sign-in lasts three months", () => {
  const { expiresAt } = issueSession({ id: ama.id, email: ama.email, name: ama.name, scope: "cms" });
  assert.equal(Math.round((Date.parse(expiresAt) - Date.now()) / 86_400_000), 90);
});
