import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { after, beforeEach, test, type TestContext } from "node:test";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import type { AnalyticsReport } from "../../contracts/analytics/index.js";
import { SAMPLE_PEOPLE, sampleAgency } from "../../domains/agency/sample.js";
import { signSessionToken } from "../../domains/auth/server/index.js";
import { cloneSeedCollections } from "../../domains/cms-schema/seed/index.js";
import analytics from "../../routes/cms/analytics.js";
import record from "../../routes/cms/collections/[collectionId]/records/[recordId].js";
import { setAgencyStoreForTests } from "../agency/service.js";
import { MemoryAgencyStore } from "../agency/store.js";
import { MemoryDataStore } from "../cms/memory-store.js";
import { withinResponse } from "../cms/public-content.js";
import { setDataStoreForTests } from "../cms/resolve-store.js";
import type { ApiResponse } from "../http.js";

const AUTH = "fixture-auth-secret-of-at-least-32-characters";
const keys = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
const { hannah: siteAdmin, daniel: editor, sofia: outsider } = SAMPLE_PEOPLE;

const environment = process.env;
after(() => {
  process.env = environment;
  setAgencyStoreForTests(undefined);
  setDataStoreForTests(undefined);
});

let property = 1000;
beforeEach(() => {
  property += 1;
  process.env = {
    NODE_ENV: "test", AGENCY_STORE: "memory", CMS_DATA_BACKEND: "file", AUTH_SECRET: AUTH, CMS_AUTH_MODE: "env",
    GA4_SERVICE_ACCOUNT: JSON.stringify({ client_email: `reports-${property}@agency.example`, private_key: keys.privateKey })
  };
  const doc = sampleAgency();
  const site = doc.workspaces.find(({ key }) => key === "cedar-house")!.sites.find(({ slug }) => slug === "shop")!;
  site.features = ["analytics"];
  site.config = { version: 1, analytics: { propertyId: String(property) } };
  setAgencyStoreForTests(new MemoryAgencyStore(doc));
  setDataStoreForTests(new MemoryDataStore(cloneSeedCollections));
});

type Person = { id: string; email: string; name: string };
type Result<T> = { status?: number; body?: ApiResponse<T>; headers: Record<string, string> };
async function call<T = AnalyticsReport>(handler: typeof analytics, person: Person | undefined, request: object): Promise<Result<T>> {
  const result: Result<T> = { headers: {} };
  const authorization = person && `Bearer ${signSessionToken({ sub: person.id, email: person.email, name: person.name, scope: "cms", ttlSeconds: 3600 }, AUTH).token}`;
  const response = {
    setHeader(name: string, value: string) { result.headers[name.toLowerCase()] = value; return this; },
    status(code: number) { result.status = code; return this; },
    json(value: ApiResponse<T>) { result.body = structuredClone(value); return this; },
    end() { return this; }
  };
  await handler({ method: "GET", headers: { authorization, "x-workspace": "cedar-house", "x-site": "shop" }, query: {}, ...request } as unknown as VercelRequest,
    response as unknown as VercelResponse);
  return result;
}
const month = { from: "2026-03-01", to: "2026-03-03" };
const report = (query: object, person: Person | undefined = editor) => call(analytics, person, { query: { ...month, ...query } });
const data = <T>({ status, body }: Result<T>): T => {
  assert.equal(status, 200, JSON.stringify(body));
  assert.ok(body?.ok);
  return body.data;
};
const refused = ({ status, body }: Result<unknown>, expected: number, code: string) => {
  assert.equal(status, expected, JSON.stringify(body));
  assert.ok(body && !body.ok);
  assert.equal(body.error.code, code);
  return body.error.message;
};

type Requests = Array<Record<string, unknown> & { dateRanges: object[] }>;
const rows = (...items: Array<[string[], number[]]>) => ({
  rowCount: items.length,
  rows: items.map(([dimensions, metrics]) => ({ dimensionValues: dimensions.map((value) => ({ value })), metricValues: metrics.map((value) => ({ value: String(value) })) }))
});

function google(t: TestContext, answer: (requests: Requests) => unknown[] | Response) {
  const calls: Array<{ url: string; requests?: Requests }> = [];
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    if (input === "https://oauth2.googleapis.com/token") {
      calls.push({ url: input });
      const [head, body, signature] = String((init.body as URLSearchParams).get("assertion")).split(".");
      assert.ok(verify("RSA-SHA256", Buffer.from(`${head}.${body}`), keys.publicKey, Buffer.from(signature, "base64url")));
      const claims = JSON.parse(Buffer.from(body, "base64url").toString());
      assert.equal(claims.scope, "https://www.googleapis.com/auth/analytics.readonly");
      return Response.json({ access_token: "short-lived" });
    }
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer short-lived");
    const { requests } = JSON.parse(String(init.body)) as { requests: Requests };
    calls.push({ url: input, requests });
    const reports = answer(requests);
    return reports instanceof Response ? reports : Response.json({ reports });
  });
  return calls;
}

test("the overview fills quiet days and compares the period with the one before it", async (t) => {
  const calls = google(t, () => [
    rows([["20260301"], [5, 6, 9, 0.5, 30]], [["20260303"], [2, 2, 3, 1, 12.5]]), rows([[], [6, 8, 12, 0.6, 25]]), {}
  ]);
  const result = await report({ report: "overview" });
  assert.equal(result.headers["cache-control"], "private, no-store");
  assert.deepEqual(data(result), {
    report: "overview", ...month,
    rows: [
      { visitors: 5, sessions: 6, views: 9, engaged: 0.5, time: 30, date: "2026-03-01" },
      { visitors: 0, sessions: 0, views: 0, engaged: 0, time: 0, date: "2026-03-02" },
      { visitors: 2, sessions: 2, views: 3, engaged: 1, time: 12.5, date: "2026-03-03" }
    ],
    totals: { visitors: 6, sessions: 8, views: 12, engaged: 0.6, time: 25 },
    previous: { visitors: 0, sessions: 0, views: 0, engaged: 0, time: 0 }
  });
  assert.equal(calls[1].url, `https://analyticsdata.googleapis.com/v1beta/properties/${property}:batchRunReports`);
  assert.deepEqual(calls[1].requests!.map(({ dateRanges }) => dateRanges), [
    [{ startDate: "2026-03-01", endDate: "2026-03-03" }], [{ startDate: "2026-03-01", endDate: "2026-03-03" }], [{ startDate: "2026-02-26", endDate: "2026-02-28" }]
  ]);
  data(await report({ report: "overview" }));
  assert.equal(calls.length, 2, "the same report is reused for a few minutes");
});

test("scroll depth and forms are worked out per page and per form", async (t) => {
  google(t, ([request]) => [String((request.dimensions as Array<{ name: string }>)[0].name) === "pagePath"
    ? rows([["/", "page_view", "(not set)"], [40]], [["/", "scroll", "25"], [30]], [["/", "scroll", "90"], [10]], [["/quiet", "scroll", "25"], [3]])
    : rows([["contact", "form_start"], [8]], [["contact", "form_submit"], [2]], [["(not set)", "form_submit"], [1]])]);
  assert.deepEqual(data(await report({ report: "scroll" })).rows, [{ page: "/", views: 40, depth25: 0.75, depth50: 0, depth75: 0, depth90: 0.25 }]);
  assert.deepEqual(data(await report({ report: "forms" })).rows, [
    { form: "contact", starts: 8, submits: 2, completed: 0.25 }, { form: "", starts: 0, submits: 1, completed: 0 }
  ]);
});

test("rare events on a large website still count, and only the listed pages are cut off", async (t) => {
  const pages = Array.from({ length: 1200 }, (_, index) => `/page-${index}`);
  const calls = google(t, () => [rows(
    ...pages.map((page): [string[], number[]] => [[page, "page_view", "(not set)"], [100]]), ...pages.map((page): [string[], number[]] => [[page, "scroll", "90"], [30]])
  )]);
  const result = data(await report({ report: "scroll" }));
  assert.equal(calls[1].requests![0].limit, "25000");
  assert.equal(result.rows.length, 1000);
  assert.ok(result.rows.every(({ depth90 }) => depth90 === 0.3));
  assert.equal(result.more, true);
});

test("filters reach the provider as exact values, and a cut-off list says so", async (t) => {
  const calls = google(t, () => [{ ...rows([["Book", "https://example.test/book", "/fr/a:b"], [4, 3]]), rowCount: 4000 }]);
  const result = data(await report({ report: "clicks", filter: ["page:/fr/a:b", "country:France"] }));
  assert.deepEqual(result.rows, [{ text: "Book", link: "https://example.test/book", page: "/fr/a:b", clicks: 4, visitors: 3 }]);
  assert.equal(result.more, true);
  assert.deepEqual(calls[1].requests![0].dimensionFilter, { andGroup: { expressions: [
    { filter: { fieldName: "eventName", inListFilter: { values: ["click"] } } },
    { filter: { fieldName: "pagePath", stringFilter: { value: "/fr/a:b", caseSensitive: true } } },
    { filter: { fieldName: "country", stringFilter: { value: "France", caseSensitive: true } } }
  ] } });
});

test("only signed-in people with access to the website read its reports, from its own property", async (t) => {
  const calls = google(t, () => [rows()]);
  refused(await call(analytics, undefined, { query: { report: "pages", ...month } }), 401, "unauthorized");
  assert.ok([403, 404].includes((await report({ report: "pages" }, outsider)).status!));
  for (const query of [
    { report: "__proto__" }, { report: "revenue" }, {}, { report: "pages", from: "2026-02-30" }, { report: "pages", from: "7daysAgo" }, { report: "pages", from: "2026-04-01" },
    { report: "pages", from: "2020-01-01" }, { report: "pages", filter: "eventName:purchase" }, { report: "pages", filter: ["page:/a", "page:/b"] }, { report: "pages", filter: "page:" }
  ]) refused(await report(query), 400, "invalid_query");
  assert.equal(calls.length, 0);
  data(await report({ report: "pages", propertyId: "9" }));
  assert.match(calls[1].url, new RegExp(`/${property}:`));
});

test("a missing connection and a refusal are told apart, and nothing from the provider leaks", async (t) => {
  let status = 403;
  const calls = google(t, () => new Response("Property 1234 belongs to secret@example.test", { status }));
  for (const [answer, expected, code] of [[403, 502, "analytics_no_access"], [429, 429, "analytics_busy"], [500, 502, "analytics_unavailable"]] as const) {
    status = answer;
    const message = refused(await report({ report: "pages" }), expected, code);
    assert.doesNotMatch(message, /1234|secret/);
  }
  assert.equal(calls.filter(({ requests }) => requests).length, 3, "a failure is not reused");
  status = 401;
  refused(await report({ report: "pages" }), 502, "analytics_unavailable");
  await report({ report: "pages" });
  assert.equal(calls.filter(({ requests }) => !requests).length, 2, "a refused token is replaced");
  process.env.GA4_SERVICE_ACCOUNT = JSON.stringify({ client_email: "reports@agency.example", private_key: "broken" });
  refused(await report({ report: "devices" }), 503, "analytics_not_connected");
  process.env.GA4_SERVICE_ACCOUNT = JSON.stringify({ client_email: "revoked@agency.example", private_key: keys.privateKey });
  t.mock.method(globalThis, "fetch", async () => Response.json({ error: "invalid_grant" }, { status: 400 }));
  refused(await report({ report: "devices" }), 503, "analytics_not_connected");
  delete process.env.GA4_SERVICE_ACCOUNT;
  refused(await report({ report: "devices" }), 503, "analytics_not_connected");
});

test("only a site administrator chooses a Tag Manager container", async () => {
  const store = new MemoryDataStore(cloneSeedCollections);
  setDataStoreForTests(store);
  const path = { collectionId: "site-settings", recordId: "site-settings-main" };
  type Settings = { id: string; publishStatus: string; values: Record<string, unknown> };
  const save = async (person: Person, values: object) => {
    const current = data(await call<Settings>(record, person, { query: path }));
    return call<Settings>(record, person, { method: "PUT", query: path, body: { record: { ...current, publishStatus: "draft", values: { ...current.values, ...values } } } });
  };
  const container = { analyticsProvider: "gtm", analyticsId: "GTM-ABCD123" };
  refused(await save(editor, container), 403, "forbidden");
  data(await save(siteAdmin, container));
  data(await save(editor, { defaultMetaDescription: "An editor still saves everything else" }));
  refused(await save(editor, { analyticsId: "GTM-OTHER99" }), 403, "forbidden");
  data(await save(editor, { analyticsProvider: "none" }));
  refused(await save(editor, { analyticsProvider: "gtm" }), 403, "forbidden");
});

test("a page of published items ends before the host's response limit", () => {
  const page = { records: ["aaaa", "bbbb", "cccc"], total: 3 };
  assert.equal(withinResponse(page), page);
  assert.deepEqual(withinResponse(page, 12), { records: ["aaaa", "bbbb"], total: 3 });
  assert.deepEqual(withinResponse(page, 1).records, ["aaaa"], "one item always fits");
});
