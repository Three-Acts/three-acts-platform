import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { after, beforeEach, test, type TestContext } from "node:test";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { ANALYTICS_BREAKDOWNS, ANALYTICS_REPORTS, trafficKind, type AnalyticsReport, type ChartAnnotation } from "../../contracts/analytics/index.js";
import { SAMPLE_PEOPLE, sampleAgency } from "../../domains/agency/sample.js";
import { signSessionToken } from "../../domains/auth/server/index.js";
import { cloneSeedCollections } from "../../domains/cms-schema/seed/index.js";
import analytics from "../../routes/cms/analytics.js";
import annotations from "../../routes/cms/analytics/annotations.js";
import annotation from "../../routes/cms/analytics/annotations/[annotationId].js";
import propertyRoute from "../../routes/cms/analytics/property.js";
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
      assert.equal(claims.scope, "https://www.googleapis.com/auth/analytics.readonly", "a report never asks for more than reading");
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

test("the overview fills quiet days and compares each with the same day of the period before", async (t) => {
  const calls = google(t, () => [
    rows([["20260301"], [5, 6, 9, 0.5, 30]], [["20260303"], [2, 2, 3, 1, 12.5]], [["20260226"], [1, 4, 5, 0.25, 10]]),
    rows([["20260301", "form_submit"], [3]], [["20260301", "form_start"], [4]], [["20260303", "click"], [7]], [["20260226", "form_submit"], [1]]),
    rows([[], [6, 8, 12, 0.6, 25]]), {}, rows([["contact"], [3]])
  ]);
  const result = await report({ report: "overview" });
  assert.equal(result.headers["cache-control"], "private, no-store");
  const quiet = { visitors: 0, sessions: 0, views: 0, engaged: 0, time: 0, submissions: 0, submissionRate: 0, starts: 0, clicks: 0 };
  assert.deepEqual(data(result), {
    report: "overview", ...month,
    rows: [
      { ...quiet, visitors: 5, sessions: 6, views: 9, engaged: 0.5, time: 30, submissions: 3, submissionRate: 0.5, starts: 4, date: "2026-03-01" },
      { ...quiet, date: "2026-03-02" },
      { ...quiet, visitors: 2, sessions: 2, views: 3, engaged: 1, time: 12.5, clicks: 7, date: "2026-03-03" }
    ],
    before: [
      { ...quiet, visitors: 1, sessions: 4, views: 5, engaged: 0.25, time: 10, submissions: 1, submissionRate: 0.25, date: "2026-02-26" },
      { ...quiet, date: "2026-02-27" }, { ...quiet, date: "2026-02-28" }
    ],
    totals: { visitors: 6, sessions: 8, views: 12, engaged: 0.6, time: 25, submissions: 3, submissionRate: 0.375, starts: 4, clicks: 7 },
    previous: { ...quiet, submissions: 1 }
  });
  assert.equal(calls[1].url, `https://analyticsdata.googleapis.com/v1beta/properties/${property}:batchRunReports`);
  assert.deepEqual(calls[1].requests!.map(({ dateRanges }) => dateRanges), [
    [{ startDate: "2026-02-26", endDate: "2026-03-03" }], [{ startDate: "2026-02-26", endDate: "2026-03-03" }],
    [{ startDate: "2026-03-01", endDate: "2026-03-03" }], [{ startDate: "2026-02-26", endDate: "2026-02-28" }], [{ startDate: "2026-03-01", endDate: "2026-03-03" }]
  ]);
  data(await report({ report: "overview" }));
  assert.equal(calls.length, 2, "the same report is reused for a few minutes");
});

test("scroll depth is worked out per page, and a page keeps its own earlier figures", async (t) => {
  google(t, () => [
    rows([["/", "page_view", "(not set)"], [40]], [["/", "scroll", "25"], [30]], [["/", "scroll", "90"], [10]], [["/new", "page_view", "(not set)"], [5]], [["/quiet", "scroll", "25"], [3]]),
    rows([["/gone", "page_view", "(not set)"], [90]], [["/", "page_view", "(not set)"], [20]])
  ]);
  const none = { depth25: 0, depth50: 0, depth75: 0, depth90: 0 };
  const { rows: found, before } = data(await report({ report: "scroll" }));
  assert.deepEqual(found, [{ page: "/", views: 40, depth25: 0.75, depth50: 0, depth75: 0, depth90: 0.25 }, { page: "/new", views: 5, ...none }]);
  assert.deepEqual(before, [{ page: "/", views: 20, ...none }, {}]);
});

test("each form shows where most of its submissions came from", async (t) => {
  const calls = google(t, () => [
    rows([["contact", "form_start"], [8]], [["contact", "form_submit"], [2]], [["(not set)", "form_submit"], [3]], [["trade", "form_start"], [1]]),
    rows([["contact", "form_submit"], [4]]),
    rows([["(not set)", "/"], [3]], [["contact", "/about"], [1]], [["contact", "/contact"], [1]]), rows([["contact", "google"], [2]]), rows([["contact", "(not set)"], [2]])
  ]);
  const result = data(await report({ report: "submissions" }));
  assert.deepEqual(result.rows, [
    { form: "", submissions: 3, completed: 0, starts: 0, topPage: "/" },
    { form: "contact", submissions: 2, completed: 0.25, starts: 8, topPage: "/about", topSource: "google", topCountry: "" },
    { form: "trade", submissions: 0, completed: 0, starts: 1 }
  ]);
  assert.deepEqual(result.before, [{}, { form: "contact", submissions: 4, completed: 0, starts: 0 }, {}]);
  assert.equal(calls[1].requests!.length, 5);
});

test("a landing page's five sources add up to its sessions, and its rates weigh every source", async (t) => {
  google(t, () => [
    rows([["/", "google", "organic"], [30, 0.5, 60]], [["/", "chatgpt.com", "referral"], [10, 0.9, 100]], [["/shop", "(direct)", "(none)"], [5, 1, 10]]),
    rows([["/"], [4]]), rows([["/", "google", "organic"], [20, 0.5, 60]]), rows()
  ]);
  const { rows: found, before } = data(await report({ report: "landing" }));
  assert.deepEqual(found, [
    { landing: "/", sessions: 40, search: 30, direct: 0, links: 0, email: 0, ai: 10, submissionRate: 0.1, submissions: 4, engaged: 0.6, time: 70 },
    { landing: "/shop", sessions: 5, search: 0, direct: 5, links: 0, email: 0, ai: 0, submissionRate: 0, submissions: 0, engaged: 1, time: 10 }
  ]);
  assert.equal(before![0].sessions, 20);
  assert.deepEqual(before![1], {});
});

test("a breakdown is about one form or landing page", async (t) => {
  const calls = google(t, () => [rows([["/about"], [9]], [["/shop"], [3]]), rows()]);
  assert.deepEqual(data(await report({ report: "landing-pages", filter: ["landing:/about/", "country:France"] })).rows, [{ page: "/shop", views: 3 }]);
  assert.deepEqual((calls[1].requests![0].dimensionFilter as { andGroup: { expressions: object[] } }).andGroup.expressions[0],
    { filter: { fieldName: "landingPage", stringFilter: { value: "/about/", caseSensitive: true } } });
  for (const query of [{ report: "form-pages" }, { report: "form-pages", filter: "landing:/" }, { report: "pages", filter: "form:contact" }]) {
    refused(await report(query), 400, "invalid_query");
  }
});

test("every report returns the columns it lists and fits one request", async (t) => {
  const all = { ...ANALYTICS_REPORTS, ...ANALYTICS_BREAKDOWNS } as Record<string, { columns: ReadonlyArray<{ key: string }>; of?: string }>;
  for (const [id, { columns, of }] of Object.entries(all)) {
    const calls = google(t, (requests) => requests.map(({ dimensions = [], metrics }) => rows([
      (dimensions as Array<{ name: string }>).map(({ name }) => ({ date: "20260301", eventName: id === "scroll" ? "page_view" : "form_submit" })[name] ?? "one"), (metrics as object[]).map(() => 1)
    ])));
    const [row] = data(await report({ report: id, ...(of && { filter: `${of}:contact` }) })).rows;
    // The other two come from the platform's own count, which this website without forms doesn't have.
    assert.deepEqual(Object.keys(row).sort(), columns.map(({ key }) => key).filter((key) => !["provider", "missed", "spam"].includes(key)).sort(), id);
    assert.ok(calls.at(-1)!.requests!.length <= 5, id);
    t.mock.restoreAll();
  }
});

/** The same website on the shared database, whose count the test gives. */
function shared(t: TestContext, counts: object[] | Response, answer: Parameters<typeof google>[1]) {
  const doc = sampleAgency();
  const site = doc.workspaces.find(({ key }) => key === "cedar-house")!.sites.find(({ slug }) => slug === "shop")!;
  site.features = ["analytics", "forms"];
  site.config = { version: 1, analytics: { propertyId: String(property) } };
  setAgencyStoreForTests(new MemoryAgencyStore(doc));
  Object.assign(process.env, { AGENCY_SUPABASE_URL: "https://shared.invalid", AGENCY_SUPABASE_SERVICE_ROLE_KEY: "fixture" });
  google(t, answer);
  const outside = globalThis.fetch;
  const asked: Array<Record<string, unknown>> = [];
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    if (!String(input).startsWith("https://shared.invalid")) return outside(input, init);
    if (!String(input).endsWith("source_submission_counts")) return Response.json(true);
    asked.push(JSON.parse(String(init.body)));
    return counts instanceof Response ? counts.clone() : Response.json(counts);
  });
  return asked;
}
const count = (form: string, analytics: string, n: number, spam = false, day = "2026-03-02") => ({ day, form, spam, analytics, count: n });
/** 19 kept, of which 3 robots, while Google counted 12. One message was spam that Google saw. */
const kept = [
  count("contact", "recorded", 9), count("contact", "refused", 1), count("contact", "unanswered", 1), count("contact", "blocked", 1), count("contact", "", 3, true),
  count("newsletter", "recorded", 1), count("newsletter", "unrecorded", 1), count("custom-quote", "recorded", 2), count("contact", "", 4, false, "2026-02-27")
];
const sentForms = rows([["contact"], [9]], [["custom-quote"], [2]], [["newsletter"], [1]]);

test("the overview counts what the platform kept, without spam, and says why Google has fewer", async (t) => {
  const asked = shared(t, kept, () => [{ ...rows([["20260302"], [5, 24, 9, 0.5, 30]]), metadata: { timeZone: "Pacific/Auckland" } }, rows([["20260302", "form_submit"], [12]]), rows([[], [5, 24, 9, 0.5, 30]]), {}, sentForms]);
  const result = data(await report({ report: "overview", zone: "Africa/Johannesburg" }));
  assert.deepEqual(result.forms!.total, { submissions: 16, spam: 3, provider: 12, missed: { refused: 1, unanswered: 1, blocked: 1, unrecorded: 1 }, spamCounted: 0, extra: 0 });
  assert.equal(result.totals!.submissions, 16);
  assert.equal(result.totals!.submissionRate, 0.5, "the rate compares Google's submissions with Google's visits");
  assert.deepEqual(result.rows.map(({ submissions }) => submissions), [0, 16, 0]);
  assert.equal(result.previous!.submissions, 4);
  assert.equal(result.unavailable, undefined);
  assert.deepEqual([asked[0].first_day, asked[0].last_day, asked[0].zone, asked[0].actor_id], ["2026-02-26", "2026-03-03", "Pacific/Auckland", editor.id], "days are the property's own");
  await report({ report: "overview" });
  assert.equal(asked.length, 2, "marking spam shows at once, although Google's part is reused");
});

test("each form is checked by itself, and what can't be explained isn't given a reason", async (t) => {
  shared(t, [
    count("contact", "recorded", 5), count("contact", "", 2), count("contact", "recorded", 1, true),
    count("newsletter", "recorded", 4), count("newsletter", "recorded", 2, true), count("custom-visit", "", 3)
  ], () => [rows([["contact", "form_submit"], [4]], [["newsletter", "form_submit"], [7]], [["gone", "form_submit"], [2]]), rows([["contact", "form_submit"], [6]]), rows([["contact", "/contact"], [4]]), {}, {}]);
  const { forms, rows: found, before } = data(await report({ report: "submissions" }));
  assert.deepEqual(forms!.byForm.contact, { submissions: 7, spam: 1, provider: 4, missed: { unknown: 3 }, spamCounted: 0, extra: 0 });
  assert.deepEqual(forms!.byForm.newsletter, { submissions: 4, spam: 2, provider: 7, missed: {}, spamCounted: 2, extra: 1 });
  assert.deepEqual(forms!.byForm.gone, { submissions: 0, spam: 0, provider: 2, missed: {}, spamCounted: 0, extra: 2 });
  assert.deepEqual(forms!.byForm["custom-visit"].missed, { unknown: 3 });
  const { extra, missed, provider, spamCounted, submissions } = forms!.total;
  assert.deepEqual([submissions, provider, missed, spamCounted, extra], [14, 13, { unknown: 6 }, 2, 3], "one form's extra never hides another's gap");
  assert.equal(submissions - missed.unknown! + spamCounted + extra, provider, "the numbers on screen add up");
  assert.deepEqual(found.map(({ form, missed: not, provider: google, spam, submissions: own }) => [form, own, google, not, spam]), [["contact", 7, 4, 3, 1], ["newsletter", 4, 7, 0, 2], ["custom-visit", 3, 0, 3, 0], ["gone", 0, 2, 0, 0]]);
  assert.equal(found[0].topPage, "/contact");
  assert.deepEqual([before![0].provider, before![0].submissions], [6, 0]);
});

test("the platform's count stays when Google can't be read, and Google's when the platform can't count", async (t) => {
  shared(t, kept, () => Response.json({}, { status: 403 }));
  const alone = data(await report({ report: "overview" }));
  assert.equal(alone.unavailable, "analytics_no_access");
  assert.deepEqual(alone.forms!.total, { submissions: 16, spam: 3, missed: {}, spamCounted: 0, extra: 0 }, "without Google nothing is missed");
  assert.deepEqual(alone.rows, [{ date: "2026-03-01", submissions: 0 }, { date: "2026-03-02", submissions: 16 }, { date: "2026-03-03", submissions: 0 }]);
  delete process.env.GA4_SERVICE_ACCOUNT;
  const form = data(await report({ report: "submissions" }));
  assert.deepEqual([form.unavailable, form.rows[0]], ["analytics_not_connected", { form: "contact", submissions: 12, spam: 3 }]);
  refused(await report({ report: "pages" }), 503, "analytics_not_connected");
  refused(await report({ report: "overview", filter: "country:France" }), 503, "analytics_not_connected");
});

test("a report without the platform's count says so by leaving it out", async (t) => {
  const answer = () => [rows([["contact", "form_submit"], [4]]), {}, {}, {}, {}];
  const asked = shared(t, Response.json({ code: "PGRST202", message: "no such function" }, { status: 404 }), answer);
  const missing = data(await report({ report: "submissions" }));
  assert.deepEqual([missing.forms, missing.rows[0].submissions], [undefined, 4], "the database update hasn't run yet");
  const filtered = data(await report({ report: "submissions", filter: "country:France" }));
  assert.deepEqual([filtered.forms, filtered.rows[0].submissions, asked.length], [undefined, 4, 1], "a submission doesn't say which country it came from");
  for (const zone of ["Nowhere/Here", "+02:00", "", "undefined"]) await report({ report: "submissions", zone });
  assert.deepEqual(asked.slice(1).map(({ zone }) => zone), ["UTC", "UTC", "UTC", "UTC"], "a browser's odd zone doesn't cost anyone their reports");
});

test("a website with its own database counts its submissions too", async (t) => {
  const doc = sampleAgency();
  const site = doc.workspaces.find(({ key }) => key === "cedar-house")!.sites.find(({ slug }) => slug === "shop")!;
  site.features = ["analytics", "forms"];
  setAgencyStoreForTests(new MemoryAgencyStore(doc));
  google(t, () => []);
  const all = cloneSeedCollections()["form-submissions"].map(({ values }) => String(values.submittedAt).slice(0, 10)).sort();
  const result = data(await report({ report: "submissions", from: all[0], to: all.at(-1) }));
  assert.equal(result.unavailable, "analytics_not_connected");
  assert.equal(result.forms!.total.submissions, all.length);

  // A database that fails is a count that's missing, not a report that breaks.
  const store = new MemoryDataStore();
  store.listRecords = async () => { throw { code: "57014", message: "canceling statement due to statement timeout" }; };
  setDataStoreForTests(store);
  t.after(() => setDataStoreForTests(undefined));
  refused(await report({ report: "submissions" }), 503, "analytics_not_connected");
});

test("visits are told apart by where they came from", () => {
  for (const [source, medium, kind] of [
    ["google", "organic", "search"], ["google", "cpc", "search"], ["facebook", "cpc", "links"], ["(direct)", "(none)", "direct"], ["", "", "direct"],
    ["newsletter", "email", "email"], ["chatgpt.com", "ai-assistant", "ai"], ["www.perplexity.ai", "referral", "ai"], ["gemini.google.com", "referral", "ai"],
    ["notclaude.ai", "referral", "links"], ["instagram.com", "referral", "links"]
  ] as const) assert.equal(trafficKind(source, medium), kind, `${source} / ${medium}`);
});

test("rare events on a large website still count, and only the listed pages are cut off", async (t) => {
  const pages = Array.from({ length: 1200 }, (_, index) => `/page-${index}`);
  const calls = google(t, () => [rows(
    ...pages.map((page): [string[], number[]] => [[page, "page_view", "(not set)"], [100]]), ...pages.map((page): [string[], number[]] => [[page, "scroll", "90"], [30]])
  ), rows()]);
  const result = data(await report({ report: "scroll" }));
  assert.equal(calls[1].requests![0].limit, "25000");
  assert.equal(result.rows.length, 1000);
  assert.ok(result.rows.every(({ depth90 }) => depth90 === 0.3));
  assert.equal(result.more, true);
});

test("filters reach the provider as exact values, and a cut-off list says so", async (t) => {
  const calls = google(t, () => [{ ...rows([["Book", "https://example.test/book", "/fr/a:b"], [4, 3]]), rowCount: 4000 }, rows()]);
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
  const calls = google(t, () => [rows(), rows()]);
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

test("annotations are kept in Google Analytics, and only a change asks to edit", async (t) => {
  const name = (id: number) => `properties/${property}/reportingDataAnnotations/${id}`;
  const calls: Array<{ method?: string; url: string; body?: object; scope: string }> = [];
  let status = 200;
  let answer: object = {
    reportingDataAnnotations: [
      { name: name(1), title: "Spring sale", description: "All week", color: "RED", annotationDateRange: { startDate: { year: 2026, month: 2, day: 27 }, endDate: { year: 2026, month: 3, day: 1 } } },
      { name: name(2), title: "Too late", color: "RED", annotationDate: { year: 2026, month: 3, day: 4 } },
      { name: name(3), title: "Google changed something", systemGenerated: true, annotationDate: { year: 2026, month: 3, day: 2 } }
    ]
  };
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url === "https://oauth2.googleapis.com/token") {
      const [, body] = String((init.body as URLSearchParams).get("assertion")).split(".");
      return Response.json({ access_token: JSON.parse(Buffer.from(body, "base64url").toString()).scope.split(".").at(-1) });
    }
    calls.push({ method: init.method, url, ...(init.body && { body: JSON.parse(String(init.body)) }), scope: new Headers(init.headers).get("authorization")!.slice(7) });
    return Response.json(answer, { status });
  });
  const base = `https://analyticsadmin.googleapis.com/v1alpha/properties/${property}/reportingDataAnnotations`;
  assert.deepEqual(data(await call<ChartAnnotation[]>(annotations, editor, { query: month })), [
    { id: "1", title: "Spring sale", description: "All week", from: "2026-02-27", to: "2026-03-01" },
    { id: "3", title: "Google changed something", description: "", from: "2026-03-02", fixed: true }
  ]);
  assert.deepEqual(calls.at(-1), { method: "GET", url: `${base}?pageSize=200`, scope: "readonly" });

  answer = { name: name(4), title: "Launch", annotationDate: { year: 2026, month: 3, day: 2 } };
  assert.deepEqual(data(await call<ChartAnnotation>(annotations, editor, { method: "POST", body: { title: " Launch ", from: "2026-03-02" } })),
    { id: "4", title: "Launch", description: "", from: "2026-03-02" });
  assert.deepEqual(calls.at(-1), { method: "POST", url: base, scope: "edit", body: { title: "Launch", description: "", annotationDate: { year: 2026, month: 3, day: 2 }, color: "BLUE" } });

  const change = (request: object, person: Person | undefined = editor) => call<ChartAnnotation>(annotation, person, { query: { annotationId: "4" }, ...request });
  data(await change({ method: "PATCH", body: { title: "Launch", from: "2026-03-02", to: "2026-03-03" } }));
  assert.equal(calls.at(-1)!.url, `${base}/4?updateMask=title%2Cdescription%2CannotationDateRange`);
  data(await change({ method: "DELETE" }));
  assert.deepEqual([calls.at(-1)!.method, calls.at(-1)!.url], ["DELETE", `${base}/4`]);

  const sent = calls.length;
  for (const body of [{ title: "", from: "2026-03-02" }, { title: "Launch" }, { title: "x".repeat(61), from: "2026-03-02" }, { title: "Launch", from: "2026-03-02", to: "2026-03-01" }]) {
    refused(await change({ method: "PATCH", body }), 400, "validation_error");
  }
  refused(await change({ method: "PATCH", body: { title: "Launch", from: "2026-02-30" } }), 400, "invalid_query");
  refused(await change({ method: "DELETE", query: { annotationId: "../1" } }), 404, "not_found");
  assert.ok([403, 404].includes((await change({ method: "DELETE" }, outsider)).status!));
  assert.equal(calls.length, sent, "nothing refused here reaches Google");
  status = 403;
  assert.match(refused(await change({ method: "DELETE" }), 502, "analytics_read_only"), /Editor role/);
  status = 404;
  refused(await change({ method: "DELETE" }), 404, "not_found");
});

test("the property is named as it is in Google Analytics, for people of this website", async (t) => {
  let answer = () => Response.json({ name: `properties/${property}`, displayName: "Cedar House" });
  const asked: string[] = [];
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url === "https://oauth2.googleapis.com/token") return Response.json({ access_token: "short-lived" });
    asked.push(url);
    return answer();
  });
  assert.deepEqual(data(await call<object>(propertyRoute, editor, {})), { id: String(property), name: "Cedar House" });
  assert.deepEqual(asked, [`https://analyticsadmin.googleapis.com/v1alpha/properties/${property}`]);
  assert.ok([403, 404].includes((await call<object>(propertyRoute, outsider, {})).status!));
  assert.equal(asked.length, 1);
  answer = () => Response.json({}, { status: 403 });
  refused(await call<object>(propertyRoute, editor, {}), 502, "analytics_no_access");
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
