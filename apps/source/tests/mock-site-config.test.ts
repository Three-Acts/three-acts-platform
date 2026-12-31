import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { ApiRequestError } from "@three-acts/sdk";
import type { ApiFetch } from "@three-acts/sdk/auth";
import { createRestAgencyClient } from "../src/cms/agency-client.ts";
import { createMockAgencyClient, resetMockAgency } from "../src/cms/mock-agency.ts";
import { MOCK_LATE_PAYMENTS_KEY } from "../src/cms/mock-sites.ts";
import type { SiteConfigPatch } from "../src/cms/site-config.ts";

const key = "cedar-house";
const site = "shop";
const owner = createMockAgencyClient(() => "person-cameron");
const clientAdmin = createMockAgencyClient(() => "person-hannah");
const email = { from: "Shop <shop@cedarhouse.example>" };
const refused = (status: number, code: string) => (error: unknown) =>
  error instanceof ApiRequestError && error.status === status && error.code === code;

const settings = new Map<string, string>();
Object.defineProperty(globalThis, "window", { configurable: true, value: {
  setTimeout: globalThis.setTimeout.bind(globalThis),
  sessionStorage: { getItem: (name: string) => settings.get(name) ?? null }
} });

async function save(patch: Omit<SiteConfigPatch, "expectedVersion">) {
  return owner.updateSiteConfig(key, site, { expectedVersion: (await owner.siteConfig(key, site)).version, ...patch });
}

afterEach(() => {
  settings.clear();
  resetMockAgency();
});

test("configuration reads and writes the agency route", async () => {
  const calls: unknown[] = [];
  const apiFetch = ((path: string, init?: RequestInit) => {
    calls.push([init?.method, path, init?.body ? JSON.parse(String(init.body)) : undefined]);
    return Promise.resolve({});
  }) as ApiFetch;
  const agency = createRestAgencyClient(apiFetch);
  await agency.siteConfig("cedar", "shop");
  await agency.updateSiteConfig("cedar", "shop", { expectedVersion: 2, email: null });
  const path = "/cms/agency/workspaces/cedar/sites/shop/config";
  assert.deepEqual(calls, [["GET", path, undefined], ["PATCH", path, { expectedVersion: 2, email: null }]]);
});

test("client admins see and save pricing only", async () => {
  assert.deepEqual(await clientAdmin.siteConfig(key, site), { version: 0, shop: null, source: { shop: "none" } });
  await assert.rejects(clientAdmin.updateSiteConfig(key, site, { expectedVersion: 0, email }), refused(403, "forbidden"));
});

test("someone else’s save asks for a reload", async () => {
  await save({ email });
  await assert.rejects(owner.updateSiteConfig(key, site, { expectedVersion: 0, email: null }), refused(409, "config_changed"));
});

test("a site can’t be archived while money that arrived late isn’t handled", async () => {
  settings.set(MOCK_LATE_PAYMENTS_KEY, "2");
  await assert.rejects(owner.archiveSite(key, site), refused(409, "payments_unsettled"));
  settings.clear();
  await owner.archiveSite(key, site);
});

test("a duplicate keeps the pricing and the sender, and a cleared sender goes back to the agency’s", async () => {
  await save({ email, analytics: { propertyId: "412345678" } });
  await owner.duplicateSite(key, site, { name: "Outlet", slug: "outlet" });
  const copy = await owner.siteConfig(key, "outlet");
  assert.deepEqual([copy.version, copy.email, copy.source.email], [1, email, "stored"]);
  assert.equal(copy.analytics, null, "its reports are its own");
  assert.equal((await save({ email: null })).source.email, "environment");
});

test("only the agency connects a site’s reports, by the property’s number", async () => {
  const analytics = { propertyId: "412345678" };
  const { analyticsAccount, source } = await owner.siteConfig(key, site);
  assert.ok(analyticsAccount);
  assert.equal(source.analytics, "none");
  await assert.rejects(save({ analytics: { propertyId: "G-ABC123" } }), refused(422, "invalid"));
  const saved = await save({ analytics });
  assert.deepEqual([saved.analytics, saved.source.analytics], [analytics, "stored"]);
  await assert.rejects(clientAdmin.updateSiteConfig(key, site, { expectedVersion: saved.version, analytics: null }), refused(403, "forbidden"));
  assert.deepEqual([(await save({ analytics: null })).analytics], [null]);
});

test("a shop on the shared database chooses what a sale sends", async () => {
  settings.set("three-acts:mock-shared", "on");
  const { orderEmails, sending } = await clientAdmin.siteConfig(key, site);
  assert.deepEqual([orderEmails, sending], [{ confirmation: { on: true }, alert: { on: false, recipients: [] } }, { ready: true, replyTo: null }]);
  const chosen = { confirmation: { on: false }, alert: { on: true, recipients: ["orders@cedarhouse.example"] } };
  const saved = await clientAdmin.updateSiteConfig(key, site, { expectedVersion: 0, orderEmails: chosen });
  assert.deepEqual([saved.orderEmails, saved.source.orderEmails], [chosen, "stored"]);
  await assert.rejects(save({ orderEmails: { ...chosen, alert: { on: true, recipients: [] } } }), refused(422, "invalid"));
  assert.equal((await save({ email })).sending?.replyTo, "shop@cedarhouse.example");
  assert.equal((await save({ orderEmails: null })).source.orderEmails, "none");
});
