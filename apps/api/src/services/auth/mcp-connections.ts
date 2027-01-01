import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { VercelRequest } from "@vercel/node";
import { canSignIn, findPerson, type Person } from "../../domains/agency/index.js";
import { agencyStoreKind, cmsOrigin, loadAgency } from "../agency/service.js";
import { ApiError } from "../http.js";
import { isHosted } from "../workspaces.js";
import { getAuthSecret } from "./config.js";

/**
 * Lets an agent such as Codex connect to the Source MCP with its address alone.
 * It follows the MCP authorization specification (2026-07-28): the agent finds
 * Source through the metadata, a person approves it in the browser, and the
 * agent renews its own access from then on.
 *
 * Everything it holds is signed here and not stored. The database only counts
 * each connection's steps, so that codes and renewals work once.
 */

/** The whole of Source, as far as the person may go. There are no smaller permissions to ask for. */
export const MCP_SCOPE = "source";
const ACCESS_SECONDS = 3600;
const CODE_SECONDS = 10 * 60;
const RENEWAL_SECONDS = 90 * 24 * 3600;

type Purpose = "client" | "code" | "access" | "refresh";
type Client = { name: string; redirects: string[] };
/** Whose connection it is. Signing out of Source or a new password changes the version, which ends it. */
type Holder = { sub: string; version?: string };
type Code = Holder & { connection: string; client: string; redirect: string; challenge: string };
type Renewal = Holder & { connection: string; client: string; step: number };

/** A refusal in the shape OAuth clients read. */
export class OAuthError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) {
    super(message);
  }
}

// A key for each purpose keeps any of these from passing as another one, or as a Source session.
function signature(purpose: Purpose, body: string): Buffer {
  return createHmac("sha256", `mcp-${purpose}:${getAuthSecret()}`).update(body).digest();
}

function seal(purpose: Purpose, value: object, seconds?: number): string {
  const exp = seconds && Math.floor(Date.now() / 1000) + seconds;
  const body = Buffer.from(JSON.stringify({ ...value, exp })).toString("base64url");
  return `${body}.${signature(purpose, body).toString("base64url")}`;
}

function unseal<T>(purpose: Purpose, text: unknown): T | undefined {
  if (typeof text !== "string") return undefined;
  const [body, given, extra] = text.split(".");
  if (!body || !given || extra !== undefined) return undefined;
  const expected = signature(purpose, body);
  const actual = Buffer.from(given, "base64url");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return undefined;
  const value = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T & { exp?: number };
  return value.exp !== undefined && value.exp <= Date.now() / 1000 ? undefined : value;
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("base64url");

// ---------------------------------------------------------------------------
// Addresses

/** The API's own address. Hosted, it never comes from the request. */
function apiOrigin(request: VercelRequest): string {
  if (!isHosted()) return `http://${request.headers.host ?? "localhost:5175"}`;
  const configured = process.env.SOURCE_API_ORIGIN?.trim() ?? "";
  if (!URL.canParse(configured) || new URL(configured).protocol !== "https:") {
    throw new ApiError(503, "mcp_unconfigured", "Set SOURCE_API_ORIGIN to the API's https:// address.");
  }
  return new URL(configured).origin;
}

export function resourceMetadata(request: VercelRequest) {
  const origin = apiOrigin(request);
  return {
    resource: `${origin}/api/mcp`, resource_name: "Three Acts Source", authorization_servers: [origin],
    scopes_supported: [MCP_SCOPE], bearer_methods_supported: ["header"]
  };
}

export function serverMetadata(request: VercelRequest) {
  const origin = apiOrigin(request);
  return {
    issuer: origin,
    // Source itself, where the person is usually signed in already.
    authorization_endpoint: `${cmsOrigin()}/connect`,
    token_endpoint: `${origin}/api/auth/mcp/token`,
    registration_endpoint: `${origin}/api/auth/mcp/register`,
    response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [MCP_SCOPE], authorization_response_iss_parameter_supported: true
  };
}

/** `WWW-Authenticate` for a refused MCP call: where an agent learns how to sign in. */
export function challenge(request: VercelRequest, rejected: boolean): string {
  let origin;
  try { origin = apiOrigin(request); } catch { return 'Bearer realm="Three Acts Source"'; }
  return `Bearer ${rejected ? 'error="invalid_token", ' : ""}resource_metadata="${origin}/.well-known/oauth-protected-resource/api/mcp", scope="${MCP_SCOPE}"`;
}

// ---------------------------------------------------------------------------
// Agents

const LOOPBACK = ["127.0.0.1", "[::1]", "localhost"];
/** Editors that open themselves through their own kind of link. Any other kind could run code in Source, like `javascript:`. */
const APP_LINKS = ["cursor:", "vscode:", "vscode-insiders:"];

const onThisComputer = ({ protocol, hostname }: URL) => protocol === "http:" && LOOPBACK.includes(hostname);

function readRedirect(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 500 || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  if (url.hash || url.username || url.password) return undefined;
  return url.protocol === "https:" || onThisComputer(url) || APP_LINKS.includes(url.protocol) ? value : undefined;
}

function readClient(input: unknown): Client {
  const { client_name: name, redirect_uris: list } = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const redirects = Array.isArray(list) && list.length <= 10 ? list.map(readRedirect) : [];
  if (!redirects.length || redirects.includes(undefined)) {
    throw new OAuthError("invalid_redirect_uri", "Give one to ten redirect_uris that use https, this computer or a known app.");
  }
  // Shown to the person who approves, so nothing that hides or reorders text.
  const shown = typeof name === "string" ? name.replace(/[\p{C}\p{Z}]+/gu, " ").trim().slice(0, 60).trim() : "";
  return { name: shown || "An agent", redirects: redirects as string[] };
}

/**
 * The client ID is the registration itself, signed. So nothing is stored for an
 * agent that nobody approved. The specification's newer way, a document on the
 * agent's own website, isn't offered: reading it can fail on that website, and
 * agents that prefer it register here instead.
 */
export function registerClient(input: unknown) {
  const client = readClient(input);
  return {
    client_id: seal("client", client), client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: client.name, redirect_uris: client.redirects, token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"], response_types: ["code"]
  };
}

function findClient(id: unknown): Client {
  const client = unseal<Client>("client", id);
  if (!client) throw new OAuthError("invalid_client", "Source doesn’t know this agent. Connect it again.");
  return client;
}

/** An agent on this computer listens on any free port, so the port may differ from the registered one. */
function sameRedirect(registered: string, asked: string): boolean {
  if (registered === asked) return true;
  const [one, two] = [new URL(registered), new URL(asked)];
  if (!onThisComputer(one) || !onThisComputer(two)) return false;
  one.port = two.port = "";
  return one.href === two.href;
}

// ---------------------------------------------------------------------------
// Approval

export type ConnectionRequest = Partial<Record<
  "response_type" | "client_id" | "redirect_uri" | "code_challenge" | "code_challenge_method" | "state" | "resource", unknown>>;

function checkRequest(request: VercelRequest, input: ConnectionRequest) {
  const client = findClient(input.client_id);
  const redirect = readRedirect(input.redirect_uri);
  if (!redirect || !client.redirects.some((registered) => sameRedirect(registered, redirect))) {
    throw new OAuthError("invalid_request", "This agent asked to return to an address it didn’t register. Connect it again.");
  }
  const { code_challenge: challenge, state, resource } = input;
  if (input.response_type !== "code" || input.code_challenge_method !== "S256" ||
      typeof challenge !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(challenge) ||
      (state !== undefined && (typeof state !== "string" || state.length > 2000))) {
    throw new OAuthError("invalid_request", "This agent’s request is incomplete. Connect it again.");
  }
  checkResource(request, resource);
  return { client, redirect, challenge, state };
}

function checkResource(request: VercelRequest, resource: unknown) {
  if (resource !== undefined && resource !== resourceMetadata(request).resource) {
    throw new OAuthError("invalid_target", "This agent asked for something other than the Source MCP.");
  }
}

/** What the person decides about. `website` is where the approval goes, when that isn't this computer. */
export function describeRequest(request: VercelRequest, input: ConnectionRequest) {
  const { client, redirect } = checkRequest(request, input);
  const url = new URL(redirect);
  return { name: client.name, website: url.protocol === "https:" ? url.host : undefined };
}

/** Where the browser goes next, with a code for the agent or with the refusal. */
export async function answerRequest(request: VercelRequest, input: ConnectionRequest, person: Person, allow: boolean) {
  const { redirect, challenge, state } = checkRequest(request, input);
  const target = new URL(redirect);
  if (allow) {
    const connection = randomUUID();
    await step(connection);
    const code: Code = { ...holder(person), connection, client: sha256(input.client_id as string), redirect, challenge };
    target.searchParams.set("code", seal("code", code, CODE_SECONDS));
  } else {
    target.searchParams.set("error", "access_denied");
  }
  if (state !== undefined) target.searchParams.set("state", state);
  target.searchParams.set("iss", apiOrigin(request));
  return { redirect: target.href };
}

// ---------------------------------------------------------------------------
// Tokens

const holder = ({ id, sessionVersion }: Person): Holder => ({ sub: id, version: sessionVersion });

/** The person behind a token, if they can still sign in and haven't ended their logins since. */
async function currentPerson({ sub, version }: Holder): Promise<Person | undefined> {
  const { doc } = await loadAgency({ fresh: true });
  const person = findPerson(doc, sub);
  return person && person.sessionVersion === version && canSignIn(doc, sub) ? person : undefined;
}

/** The person an access token stands for. Undefined for any other kind of token. Refuses one that ended. */
export async function connectedPerson(bearer: string): Promise<Person | undefined> {
  const access = unseal<Holder>("access", bearer);
  if (!access) return undefined;
  const person = await currentPerson(access);
  if (!person) throw new ApiError(401, "unauthorized", "Connect to Source again to continue.");
  return person;
}

export async function exchangeToken(request: VercelRequest, form: URLSearchParams) {
  for (const key of new Set(form.keys())) {
    if (form.getAll(key).length > 1) throw new OAuthError("invalid_request", `Send ${key} once.`);
  }
  const ended = new OAuthError("invalid_grant", "This connection has ended. Connect to Source again.");
  const grant = form.get("grant_type");
  let held: Code | Renewal;
  let seen = 0;
  if (grant === "authorization_code") {
    const code = unseal<Code>("code", form.get("code"));
    const verifier = form.get("code_verifier") ?? "";
    if (!code || code.redirect !== form.get("redirect_uri") || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || sha256(verifier) !== code.challenge) throw ended;
    held = code;
  } else if (grant === "refresh_token") {
    const renewal = unseal<Renewal>("refresh", form.get("refresh_token"));
    if (!renewal) throw ended;
    held = renewal;
    seen = renewal.step;
  } else {
    throw new OAuthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
  }
  if (held.client !== sha256(form.get("client_id") ?? "")) throw ended;
  checkResource(request, form.get("resource") ?? undefined);
  const person = await currentPerson(held);
  if (!person) throw ended;
  const next = await step(held.connection, seen);
  if (next === null) throw ended;
  const renewal: Renewal = { ...holder(person), connection: held.connection, client: held.client, step: next };
  return {
    access_token: seal("access", holder(person), ACCESS_SECONDS), token_type: "Bearer", expires_in: ACCESS_SECONDS,
    refresh_token: seal("refresh", renewal, RENEWAL_SECONDS), scope: MCP_SCOPE
  };
}

// ---------------------------------------------------------------------------
// Steps

const localSteps = new Map<string, number>();

/** Opens a connection, or moves it on from the step that was `seen`. Null when it is over. See 025_mcp_connections.sql. */
async function step(connection: string, seen?: number): Promise<number | null> {
  if (agencyStoreKind() !== "supabase") {
    // Local work and tests, in one process.
    const now = localSteps.get(connection);
    if (seen !== undefined && now !== seen) {
      localSteps.delete(connection);
      return null;
    }
    const next = seen === undefined ? 0 : seen + 1;
    localSteps.set(connection, next);
    return next;
  }
  const client = createClient(process.env.AGENCY_SUPABASE_URL!, process.env.AGENCY_SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.rpc("source_mcp_connection", { connection, seen: seen ?? null }).abortSignal(AbortSignal.timeout(4000));
  if (error) {
    console.error("[mcp] couldn't reach the connections", error.code, error.message);
    throw new ApiError(503, "unavailable", "This is temporarily unavailable. Try again in a moment.");
  }
  return data as number | null;
}
