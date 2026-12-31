import assert from "node:assert/strict";
import { after, beforeEach, test, type TestContext } from "node:test";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { SAMPLE_PEOPLE, sampleAgency } from "../../domains/agency/sample.js";
import { signSessionToken } from "../../domains/auth/server/index.js";
import agency from "../../routes/cms/agency/[...path].js";
import { EmailDeliveryError, sendEmail, sendSiteEmail } from "../email.js";
import type { ApiResponse } from "../http.js";
import { parseShopPricing } from "../shop/pricing-settings.js";
import { withWorkspace, workspaceEnv } from "../workspaces.js";
import { loadAgency, setAgencyStoreForTests } from "./service.js";
import type { SiteConfigView } from "./site-config.js";
import { MemoryAgencyStore } from "./store.js";

const AUTH = "fixture-auth-secret-of-at-least-32-characters";
const PREFIX = "WORKSPACE_CEDAR_HOUSE__SITE_SHOP_";
const PATH = "workspaces/cedar-house/sites/shop/config";
const shop = {
  currency: "ZAR", vatRate: 0.15, pricesIncludeVat: true,
  shipping: { domesticCountry: "ZA", delivery: true, domestic: 80, international: 300, freeOverInclVat: 1000 }
};

/** As it is stored, with the optional parts filled in. */
const saved = parseShopPricing(shop);

const environment = process.env;
after(() => {
  process.env = environment;
  setAgencyStoreForTests(undefined);
});
beforeEach(() => {
  process.env = { NODE_ENV: "test", AGENCY_STORE: "memory", CMS_DATA_BACKEND: "file", AUTH_SECRET: AUTH, CMS_AUTH_MODE: "env" };
  setAgencyStoreForTests(new MemoryAgencyStore(sampleAgency()));
});

type Person = { id: string; email: string; name: string };
type Result<T> = { status?: number; body?: ApiResponse<T> };
async function api<T = SiteConfigView>(method: string, path: string, person: Person, body?: unknown): Promise<Result<T>> {
  const result: Result<T> = {};
  const { token } = signSessionToken({ sub: person.id, email: person.email, name: person.name, scope: "cms", ttlSeconds: 3600 }, AUTH);
  const response = {
    setHeader() { return this; },
    status(code: number) { result.status = code; return this; },
    json(value: ApiResponse<T>) { result.body = structuredClone(value); return this; },
    end() { return this; }
  };
  await agency({ method, headers: { authorization: `Bearer ${token}` }, query: { path: path.split("/") }, body } as unknown as VercelRequest,
    response as unknown as VercelResponse);
  return result;
}
function data<T>(result: Result<T>): T {
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.ok(result.body?.ok);
  return result.body.data;
}
function refused(result: Result<unknown>, status: number, code: string) {
  assert.equal(result.status, status, JSON.stringify(result.body));
  assert.ok(result.body && !result.body.ok);
  assert.equal(result.body.error.code, code);
}

const { cameron: owner, ama: agencyAdmin, tom: teamEditor, hannah: siteAdmin, daniel: editor, sofia: outsider } = SAMPLE_PEOPLE;
const read = async (person: Person = owner) => data(await api("GET", PATH, person));
const stored = async () => (await loadAgency({ fresh: true })).doc.workspaces
  .find(({ key }) => key === "cedar-house")!.sites.find(({ slug }) => slug === "shop")!.config;
const patch = async (body: object, person: Person = owner) =>
  api("PATCH", PATH, person, { expectedVersion: (await stored())?.version ?? 0, ...body });
const onSite = async <T>(run: () => T | Promise<T>): Promise<T> =>
  withWorkspace({ headers: { "x-workspace": "cedar-house", "x-site": "shop" } }, true, async () => run(), true);

test("site admins edit pricing, only agency admins see or change the sender, and editors are refused", async () => {
  assert.deepEqual(data(await patch({ shop }, siteAdmin)), { version: 1, shop: saved, source: { shop: "stored" } });
  assert.equal(await onSite(() => workspaceEnv("SHOP_PRICING")), JSON.stringify(saved));
  for (const email of [{ from: "shop@example.test" }, null]) refused(await patch({ email }, siteAdmin), 403, "forbidden");
  for (const person of [editor, teamEditor]) {
    refused(await api("GET", PATH, person), 403, "forbidden");
    refused(await patch({ shop }, person), 403, "forbidden");
  }
  refused(await api("GET", PATH, outsider), 404, "not_found");
  data(await patch({ email: { from: "shop@example.test" } }, agencyAdmin));
  assert.deepEqual(await read(siteAdmin), { version: 2, shop: saved, source: { shop: "stored" } });
  assert.doesNotMatch(JSON.stringify(data(await api<unknown>("GET", "workspaces/cedar-house", owner))), /"config"|shop@example/);
});

test("a read shows where each section comes from", async () => {
  const none = { analytics: null, analyticsAccount: null };
  assert.deepEqual(await read(), { version: 0, shop: null, email: null, ...none, source: { shop: "none", email: "none", analytics: "none" } });
  Object.assign(process.env, { [PREFIX + "SHOP_PRICING"]: JSON.stringify(shop), EMAIL_PROVIDER: "resend", EMAIL_FROM: "agency@example.test" });
  assert.deepEqual(await read(), {
    version: 0, shop: saved, email: { from: "agency@example.test" }, ...none, source: { shop: "environment", email: "environment", analytics: "none" }
  });
  data(await patch({ email: { from: "Cedar House <Shop@Example.test>", replyTo: "help@example.test" }, shop: { ...shop, currency: "EUR" } }));
  const view = await read();
  assert.deepEqual(view.email, { from: "Cedar House <shop@example.test>", replyTo: "help@example.test" });
  assert.equal(view.shop?.currency, "EUR");
  assert.deepEqual(view.source, { shop: "stored", email: "stored", analytics: "none" });
  assert.deepEqual(data(await patch({ email: null, shop: null })).source, { shop: "environment", email: "environment", analytics: "none" });
});

test("only agency admins choose the property reports come from, and see who needs access to it", async () => {
  Object.assign(process.env, {
    [PREFIX + "GA4_PROPERTY_ID"]: "1001", GA4_SERVICE_ACCOUNT: JSON.stringify({ client_email: "reports@agency.example", private_key: "never shown" })
  });
  const view = await read();
  assert.deepEqual([view.analytics, view.source.analytics, view.analyticsAccount], [{ propertyId: "1001" }, "environment", "reports@agency.example"]);
  assert.doesNotMatch(JSON.stringify(view), /never shown/);
  for (const analytics of [{ propertyId: "2002" }, null]) refused(await patch({ analytics }, siteAdmin), 403, "forbidden");
  assert.doesNotMatch(JSON.stringify(await read(siteAdmin)), /1001|agency\.example/);
  for (const analytics of [{ propertyId: "G-ABCDEF" }, { propertyId: 2002 }, { propertyId: "../2002" }, { propertyId: "2002", other: true }, "2002", {}]) {
    refused(await patch({ analytics }), 422, "invalid");
  }
  assert.deepEqual(data(await patch({ analytics: { propertyId: " 2002 " } })).analytics, { propertyId: "2002" });
  assert.deepEqual(data(await patch({ shop })).analytics, { propertyId: "2002" }, "saving another section keeps it");
  assert.equal(data(await patch({ analytics: null })).source.analytics, "environment");
});

test("payment settings, keys, unknown names, bad values and stale versions change nothing", async () => {
  for (const body of [
    { payments: { provider: "stripe", mode: "test", methods: ["card"] } }, { secrets: { STRIPE_SECRET_KEY: "fixture" } }, { other: true },
    { email: { from: "Shop\r\nBcc: other@example.test <shop@example.test>" } }, { email: { from: "nobody" } }, { email: { from: "shop@example.test;" } }, { email: { from: "shop@example.test", replyTo: "help@example.test;" } },
    { email: { from: "shop@example.test", apiKey: "fixture" } }, { email: "shop@example.test" },
    { shop: { ...shop, vatRate: 15 } }, { shop: { ...shop, shipping: undefined } }
  ]) refused(await patch(body), 422, "invalid");
  refused(await api("PATCH", PATH, owner, { shop }), 409, "config_changed");
  refused(await patch({ expectedVersion: 4, shop }), 409, "config_changed");
  assert.equal(await stored(), undefined);
});

test("site email uses the saved sender with the agency's key, and agency email never uses it", async (t: TestContext) => {
  const sent: { key: string | null; from: string; replyTo?: string }[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    sent.push({ key: new Headers(init.headers).get("authorization"), from: body.from, replyTo: body.reply_to });
    return new Response("{}", { status: 200 });
  });
  const message = { to: "client@example.test", subject: "Hello", text: "Hello", html: "<p>Hello</p>" };
  const send = () => onSite(() => sendSiteEmail(message));
  data(await patch({ email: { from: "shop@example.test", replyTo: "help@example.test" } }));
  process.env[PREFIX + "RESEND_API_KEY"] = "re_site";
  assert.equal(await send(), "unconfigured");
  Object.assign(process.env, { EMAIL_PROVIDER: "resend", RESEND_API_KEY: "re_agency", EMAIL_FROM: "agency@example.test" });
  assert.equal(await send(), "email");
  await onSite(() => sendEmail(message));
  data(await patch({ email: null }));
  await send();
  const key = "Bearer re_agency";
  assert.deepEqual(sent, [
    { key, from: "shop@example.test", replyTo: "help@example.test" },
    { key, from: "agency@example.test", replyTo: undefined },
    { key, from: "agency@example.test", replyTo: undefined }
  ]);
});

/** As on the shared database, where a site's shop can send. */
const sharedShop = () => {
  const doc = sampleAgency();
  doc.workspaces.find(({ key }) => key === "cedar-house")!.sites.find(({ slug }) => slug === "shop")!.shop = true;
  setAgencyStoreForTests(new MemoryAgencyStore(doc));
  Object.assign(process.env, { SOURCE_SHARED_CMS: "1", AGENCY_SUPABASE_URL: "https://agency.invalid", AGENCY_SUPABASE_SERVICE_ROLE_KEY: "fixture" });
};
const on = { confirmation: { on: true }, alert: { on: true, recipients: ["orders@cedar.example"] } };

test("a shop's admins choose what a sale sends, and see where a buyer's answer goes", async () => {
  assert.equal((await read(siteAdmin)).orderEmails, undefined);
  refused(await patch({ orderEmails: on }, siteAdmin), 422, "invalid");
  sharedShop();
  const first = await read(siteAdmin);
  assert.deepEqual(first.orderEmails, { confirmation: { on: true }, alert: { on: false, recipients: [] } });
  assert.deepEqual([first.sending, first.source.orderEmails], [{ ready: false, replyTo: null }, "none"]);
  Object.assign(process.env, { EMAIL_PROVIDER: "resend", EMAIL_FROM: "agency@example.test" });
  assert.deepEqual((await read(siteAdmin)).sending, { ready: true, replyTo: null }, "nobody at the shop reads the agency's sender");
  refused(await patch({ orderEmails: on }, editor), 403, "forbidden");
  const view = data(await patch({ orderEmails: {
    confirmation: { on: true, message: "  Packed by hand. ", replyTo: " Help@Cedar.example " },
    alert: { on: true, recipients: ["Orders@cedar.example", "orders@cedar.example "] }
  } }, siteAdmin));
  assert.deepEqual([view.orderEmails, view.source.orderEmails], [{
    confirmation: { on: true, message: "Packed by hand.", replyTo: "help@cedar.example" }, alert: { on: true, recipients: ["orders@cedar.example"] }
  }, "stored"]);
  data(await patch({ email: { from: "Cedar <shop@cedar.example>" } }));
  const own = await read(siteAdmin);
  assert.deepEqual([own.sending, own.email, own.orderEmails], [{ ready: true, replyTo: "shop@cedar.example" }, undefined, view.orderEmails]);
  assert.equal(data(await patch({ orderEmails: null }, siteAdmin)).source.orderEmails, "none");
});

test("order email settings that can't be sent change nothing", async () => {
  sharedShop();
  const alert = (recipients: unknown) => ({ ...on, alert: { on: true, recipients } });
  const confirmation = (change: object) => ({ ...on, confirmation: { on: true, ...change } });
  for (const orderEmails of [
    {}, "on", [], { confirmation: on.confirmation }, { ...on, other: true }, { ...on, confirmation: { on: "yes" } }, confirmation({ subject: "Hi" }),
    confirmation({ message: "x".repeat(1001) }), confirmation({ message: 5 }), confirmation({ replyTo: "nobody" }), confirmation({ replyTo: "help@cedar.example;" }), confirmation({ replyTo: "help@cedar,example.com" }),
    alert([]), alert("orders@cedar.example"), alert(["nobody"]), alert(["a@cedar.example,b@cedar.example"]), alert(["Orders <a@cedar.example>"]),
    alert([1, 2, 3, 4, 5, 6].map((number) => `${number}@cedar.example`))
  ]) refused(await patch({ orderEmails }), 422, "invalid");
  refused(await patch({ orderEmails: alert([5]) }), 422, "required");
  assert.equal(await stored(), undefined);
});

test("an email in the shop's name keeps the agency's address, and an answer lost earlier isn't a failure", async (t: TestContext) => {
  const senders: string[] = [];
  let answer = () => new Response("{}", { status: 200 });
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    senders.push(JSON.parse(String(init.body)).from);
    return answer();
  });
  Object.assign(process.env, { EMAIL_PROVIDER: "resend", RESEND_API_KEY: "re_agency", EMAIL_FROM: "Three Acts <agency@example.test>" });
  const send = (fromName?: string) => onSite(() => sendSiteEmail({ to: "client@example.test", subject: "Hello", text: "Hello", html: "Hello", fromName }));
  await send();
  await send('Cedar, "Clay"\r\nBcc: <x@example.test>');
  data(await patch({ email: { from: "shop@example.test" } }));
  await send("Cedar");
  data(await patch({ email: { from: "Our shop <shop@example.test>" } }));
  await send("Cedar");
  assert.deepEqual(senders, [
    "Three Acts <agency@example.test>", '"Cedar, Clay Bcc: x@example.test" <agency@example.test>', '"Cedar" <shop@example.test>', "Our shop <shop@example.test>"
  ]);
  for (const [name, accepted] of [["invalid_idempotent_request", true], ["concurrent_idempotent_requests", false]] as const) {
    answer = () => Response.json({ name }, { status: 409 });
    await assert.rejects(send(), (error) => error instanceof EmailDeliveryError && error.accepted === accepted);
  }
});
