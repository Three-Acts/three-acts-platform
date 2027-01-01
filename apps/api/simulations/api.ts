/**
 * The real API in its hosted configuration, with the services it calls replaced
 * by local ones. Rate limits, session rules and the shared database behave as
 * they do in production.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createHash, createHmac } from "node:crypto";
import http, { createServer, type RequestOptions } from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";

const lab = process.env.LAB_DIR ?? "/tmp/three-acts-lab";
const instance = process.env.LAB_INSTANCE ?? "1";
mkdirSync(`${lab}/log`, { recursive: true });
mkdirSync(`${lab}/deployments`, { recursive: true });
const note = (file: string, entry: object) => appendFileSync(`${lab}/log/${file}.jsonl`, JSON.stringify({ at: new Date().toISOString(), instance, ...entry }) + "\n");

// Settings --------------------------------------------------------------------
const base64 = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
const unsigned = `${base64({ alg: "HS256", typ: "JWT" })}.${base64({ role: "service_role" })}`;
const serviceKey = `${unsigned}.${createHmac("sha256", "local-lab-jwt-secret-of-at-least-32-characters").update(unsigned).digest("base64url")}`;
const settings: Record<string, string | undefined> = {
  ...process.env,
  VERCEL: "1", VERCEL_ENV: "preview", SOURCE_SHARED_CMS: "1",
  AGENCY_SUPABASE_URL: "https://database.lab.example", AGENCY_SUPABASE_SERVICE_ROLE_KEY: serviceKey,
  AUTH_SECRET: "local-lab-auth-secret-of-at-least-32-characters",
  CMS_OWNER_EMAIL: "owner@agency.example", CMS_EDITORS: "owner@agency.example:lab-password-1", CMS_AGENCY_NAME: "Lab Agency",
  CMS_WORKSPACES: JSON.stringify([{ slug: "agency-own", name: "Agency's own", members: [], sites: [{ slug: "main", name: "Agency site" }] }]),
  WORKSPACE_AGENCY_OWN_SUPABASE_URL: "https://unused.lab.example", WORKSPACE_AGENCY_OWN_SUPABASE_SERVICE_ROLE_KEY: "unused",
  CMS_ORIGIN: "https://source.lab.example", EMAIL_PROVIDER: "resend", EMAIL_FROM: "Lab <mail@agency.example>", RESEND_API_KEY: "lab",
  CRON_SECRET: "local-lab-cron-secret-of-32-characters", API_ALLOWED_ORIGINS: "http://localhost:5194,http://localhost:4321",
  CMS_DATA_DIR: `${lab}/files`
};
/** Every website gets its own project, address and credentials without listing it anywhere. */
export const slugOf = (prefix: string) => prefix.replace(/_$/, "").replace("__SITE_", "--").replaceAll("_", "-").toLowerCase();
const perSite: Record<string, (prefix: string) => string> = {
  VERCEL_PROJECT_ID: (prefix) => `prj_${slugOf(prefix).replaceAll("-", "_")}`,
  VERCEL_STAGING_PROJECT_ID: (prefix) => `prj_${slugOf(prefix).replaceAll("-", "_")}_staging`,
  VERCEL_TOKEN: () => "lab", PAYMENT_MODE: () => "demo", STAGING_CONTENT_SECRET: () => "lab-staging-content-secret-of-32-chars",
  PAYMENT_PROVIDER: () => "mock",
  // The template's own renderer for drafts, when one runs for the website that `preview-site` names.
  DRAFT_PREVIEW_ORIGIN: (prefix) => existsSync(`${lab}/preview-site`) && readFileSync(`${lab}/preview-site`, "utf8").trim() === slugOf(prefix) ? "https://preview.lab.example" : "",
  DRAFT_PREVIEW_SECRET: () => "local-lab-preview-secret-of-32-characters",
  PUBLISH_VERIFY_ORIGIN: (prefix) => `https://${slugOf(prefix)}.sites.example.org`
};
process.env = new Proxy(settings as NodeJS.ProcessEnv, {
  get(target, name) {
    if (typeof name !== "string" || name in target) return Reflect.get(target, name) as string | undefined;
    const [, prefix, key] = /^WORKSPACE_([A-Z0-9_]+?_)(VERCEL_STAGING_PROJECT_ID|VERCEL_PROJECT_ID|DRAFT_PREVIEW_ORIGIN|DRAFT_PREVIEW_SECRET|VERCEL_TOKEN|PAYMENT_MODE|PAYMENT_PROVIDER|PUBLISH_VERIFY_ORIGIN|STAGING_CONTENT_SECRET)$/.exec(name) ?? [];
    return key ? perSite[key]?.(prefix) : undefined;
  }
});

// The hosting provider and the websites ----------------------------------------
const hostOf = (project: string) => `${project.replace(/^prj_/, "").replaceAll("_", "-")}.sites.example.org`;
type Deployment = { id: string; projectId: string; createdAt: number; readyAt: number; failed?: boolean; marker?: unknown };
const pathFor = (project: string) => `${lab}/deployments/${project}.json`;
const deploymentsOf = (project: string): Deployment[] => existsSync(pathFor(project)) ? JSON.parse(readFileSync(pathFor(project), "utf8")) as Deployment[] : [];
const stateOf = (entry: Deployment) => Date.now() < entry.readyAt ? "BUILDING" : entry.failed ? "ERROR" : "READY";
/** Seconds a build takes, or `fail`. Written by a test to `build-behaviour`. */
const behaviour = () => existsSync(`${lab}/build-behaviour`) ? readFileSync(`${lab}/build-behaviour`, "utf8").trim() : "1";
const live = (project: string) => deploymentsOf(project).filter((entry) => stateOf(entry) === "READY").at(-1);

async function vercel(url: URL, init?: RequestInit): Promise<Response> {
  const [, project] = /^\/v\d+\/projects\/([^/]+)/.exec(url.pathname) ?? [];
  if (behaviour() === "outage") return Response.json({ error: { code: "internal", message: "Unavailable" } }, { status: 500 });
  if (/^\/v9\/projects\/[^/]+$/.test(url.pathname)) return Response.json({ id: project, name: project.slice(4), link: { type: "github", org: "lab", repo: "website", repoId: 1, productionBranch: "main" } });
  if (/\/domains$/.test(url.pathname) && init?.method !== "POST") return Response.json({ domains: [{ name: hostOf(project), apexName: "example.org", verified: true, createdAt: 1 }], pagination: { next: null } });
  if (/^\/v6\/domains\/.+\/config$/.test(url.pathname)) return Response.json({ misconfigured: false });
  if (url.pathname === "/v13/deployments" && init?.method === "POST") {
    const { project: target } = JSON.parse(String(init.body)) as { project: string };
    const seconds = behaviour() === "fail" ? 1 : Number(behaviour()) || 1;
    const entry: Deployment = { id: "dpl_" + createHash("sha256").update(target + Date.now() + Math.random()).digest("hex").slice(0, 20), projectId: target, createdAt: Date.now(), readyAt: Date.now() + seconds * 1000, ...(behaviour() === "fail" ? { failed: true } : {}) };
    writeFileSync(`${pathFor(target)}.${process.pid}`, JSON.stringify([...deploymentsOf(target), entry].slice(-20)));
    renameSync(`${pathFor(target)}.${process.pid}`, pathFor(target));
    note("deployments", entry);
    await realFetch("http://127.0.0.1:5320/build", { method: "POST", body: JSON.stringify(entry) }).catch(() => undefined);
    return Response.json({ id: entry.id });
  }
  const shape = (entry: Deployment) => ({ uid: entry.id, projectId: entry.projectId, readyState: stateOf(entry), createdAt: entry.createdAt, ready: stateOf(entry) === "READY" ? entry.readyAt : undefined, url: hostOf(entry.projectId) });
  if (url.pathname === "/v6/deployments") return Response.json({ deployments: deploymentsOf(url.searchParams.get("projectId") ?? "").toReversed().slice(0, Number(url.searchParams.get("limit") ?? 20)).map(shape) });
  const byId = /^\/v13\/deployments\/(dpl_\w+)$/.exec(url.pathname)?.[1];
  if (byId) {
    const { readdirSync } = await import("node:fs");
    const found = readdirSync(`${lab}/deployments`).flatMap((file) => deploymentsOf(file.slice(0, -5))).find(({ id }) => id === byId);
    return found ? Response.json(shape(found)) : Response.json({}, { status: 404 });
  }
  const alias = /^\/v4\/aliases\/(.+)$/.exec(url.pathname)?.[1];
  if (alias) return Response.json({ deploymentId: live("prj_" + alias.replace(".sites.example.org", "").replaceAll("-", "_"))?.id ?? null });
  return Response.json({ error: { code: "not_found", message: url.pathname } }, { status: 404 });
}

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname === "database.lab.example") {
    const target = "http://127.0.0.1:5310" + url.pathname.replace(/^\/rest\/v1/, "") + url.search;
    if (existsSync(`${lab}/database-outage`)) throw new TypeError("fetch failed");
    return realFetch(target, init);
  }
  if (url.hostname === "preview.lab.example") return realFetch("http://127.0.0.1:5321" + url.pathname, init);
  if (url.hostname === "api.vercel.com") return vercel(url, init);
  if (url.hostname === "api.resend.com") {
    if (existsSync(`${lab}/email-outage`)) return new Response("Temporary outage", { status: 503 });
    note("email", JSON.parse(String(init?.body)) as object);
    return Response.json({ id: "sent" });
  }
  if (["127.0.0.1", "localhost"].includes(url.hostname)) return realFetch(input, init);
  note("blocked", { url: url.origin + url.pathname });
  throw new TypeError("fetch failed");
};

/** The websites themselves. Each serves the revision its last finished build was made from. */
const realHttps = https.request;
(https as { request: unknown }).request = (target: string | URL | RequestOptions, options: unknown, done: unknown) => {
  const url = target instanceof URL ? target : null;
  if (url?.hostname.endsWith(".sites.example.org")) {
    return http.request({ host: "127.0.0.1", port: 5320, path: url.pathname + url.search, method: "GET", headers: { "x-lab-host": url.hostname } }, done as (response: http.IncomingMessage) => void);
  }
  return (realHttps as (...args: unknown[]) => http.ClientRequest)(target, options, done);
};
syncBuiltinESMExports();

// The API -----------------------------------------------------------------------
for (const level of ["error", "warn"] as const) {
  const original = console[level].bind(console);
  console[level] = (...values: unknown[]) => {
    note("console", { level, text: values.map((value) => value instanceof Error ? value.stack ?? value.message : typeof value === "string" ? value : JSON.stringify(value)).join(" ").slice(0, 2000) });
    original(...values);
  };
}
process.on("unhandledRejection", (reason) => note("console", { level: "unhandled", text: reason instanceof Error ? reason.stack : String(reason) }));

const { dispatch } = await import("../src/http/dispatch.js");
const { FileBlobStore } = await import("../src/services/cms/file-store.js");
const { setBlobStoreForTests } = await import("../src/services/cms/resolve-store.js");
setBlobStoreForTests(new FileBlobStore({ dir: `${lab}/files` }));

createServer((request, response) => {
  const started = performance.now();
  response.on("finish", () => note("requests", {
    method: request.method, path: request.url?.split("?")[0], status: response.statusCode, ms: Math.round(performance.now() - started),
    site: `${String(request.headers["x-workspace"] ?? "")}/${String(request.headers["x-site"] ?? "")}`, simulation: request.headers["x-lab-simulation"]
  }));
  void dispatch(request, response);
}).listen(Number(process.env.PORT), "127.0.0.1", () => console.info(`API ${instance} on ${process.env.PORT}`));
