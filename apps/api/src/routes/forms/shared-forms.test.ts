import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { OTHER_FORMS_ID } from "../../contracts/forms/index.js";
import { sampleAgency, SAMPLE_PEOPLE as P } from "../../domains/agency/sample.js";
import type { SiteForms } from "../../domains/agency/index.js";
import type { CmsCollectionSummary, CmsRecord } from "../../domains/cms-schema/index.js";
import { setAgencyStoreForTests } from "../../services/agency/service.js";
import type { SiteFeatureSettings } from "../../contracts/site-contract.js";
import type { SiteFormSettings } from "../../services/agency/site-forms.js";
import { MemoryAgencyStore } from "../../services/agency/store.js";
import { issueSession } from "../../services/auth/sessions.js";
import { normalizeAnswerSnapshot } from "../../services/forms/answers.js";
import { referencedAssetUrls } from "../../services/cms/asset-references.js";
import { withWorkspace } from "../../services/workspaces.js";
import agency from "../cms/agency/[...path].js";
import collections from "../cms/collections.js";
import records from "../cms/collections/[collectionId]/records.js";
import workspaces from "../cms/workspaces.js";
import submit from "./submit.js";

type Row = { id: string; receipt: string; record: CmsRecord };
type Options = { forms?: SiteForms; hosted?: boolean; rejectSubmit?: string; loseAnswer?: boolean; allow?: (maximum: number) => boolean; seen?: string };

/**
 * The database rules are proved against PostgreSQL in integration/shared-forms.*.
 * This stand-in only stores rows and answers with the documented results.
 */
function fixture(t: TestContext, options: Options = {}) {
  const original = process.env;
  process.env = {
    NODE_ENV: "test", SOURCE_SHARED_CMS: "1", AGENCY_SUPABASE_URL: "https://shared.invalid", AGENCY_SUPABASE_SERVICE_ROLE_KEY: "fixture",
    AUTH_SECRET: "fixture-auth-secret-that-is-long-enough", CMS_ORIGIN: "https://source.example.test",
    EMAIL_PROVIDER: "resend", EMAIL_FROM: "forms@example.test", RESEND_API_KEY: "fixture",
    ...(options.hosted && { VERCEL: "1" })
  };
  t.after(() => {
    setAgencyStoreForTests(undefined);
    process.env = original;
  });
  const doc = sampleAgency();
  const cedar = doc.workspaces.find(({ key }) => key === "cedar-house")!;
  // Local allowances are counted per site. A new address keeps tests independent.
  const [site, sibling] = ["a", "b"].map((name) => `${name}-${randomUUID().slice(0, 8)}`);
  for (const slug of [site, sibling]) cedar.sites.push({ slug, name: "Form site", createdAt: cedar.createdAt, features: ["forms"] });
  cedar.sites.at(-2)!.forms = options.forms;
  setAgencyStoreForTests(new MemoryAgencyStore(doc));

  const rows = new Map<string, Row[]>();
  const emails: { to: string[]; subject: string; text: string; html: string; reply_to?: string }[] = [];
  const maxima: number[] = [];
  const submitted: { undefined: boolean; defined: string[] }[] = [];
  let reads = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const input = JSON.parse(String(init.body));
    if (String(url).startsWith("https://api.resend.com")) {
      emails.push(input);
      return Response.json({ id: "sent" });
    }
    const name = String(url).split("/").at(-1);
    if (name === "consume_request_limit") {
      maxima.push(input.maximum);
      return Response.json(options.allow?.(input.maximum) ?? true);
    }
    if (name === "source_cms") return Response.json({ records: {}, generation: 0, revision: "initial", deletions: [] });
    if (options.rejectSubmit) return Response.json({ code: options.rejectSubmit, message: "secret answers" }, { status: 400 });
    const stored = rows.get(input.website) ?? [];
    rows.set(input.website, stored);
    if (name === "source_form_submit") {
      const { id, receipt, record } = input.input;
      const previous = stored.find((row) => row.id === id);
      if (previous) return Response.json(previous.receipt === receipt ? "duplicate" : "conflict");
      if (!record) return Response.json("missing");
      stored.push({ id, receipt, record });
      submitted.push(input.input);
      if (options.loseAnswer) throw new TypeError("connection reset");
      return Response.json("created");
    }
    assert.equal(name, "source_forms");
    reads++;
    assert.ok(input.actor_id, "an inbox read always names the reader");
    if (input.operation === "count") return Response.json(stored.length);
    if (input.operation === "seen") return Response.json([{ id: options.seen ?? "contact", count: 2, lastAt: "2026-12-01T10:00:00.000Z" }]);
    if (input.operation === "usage") return Response.json({ records: 4, bytes: 900, submissions: 8000 });
    assert.equal(input.operation, "list");
    const { offset, limit } = input.input;
    return Response.json({ records: stored.slice(offset, offset + limit).map(({ record }) => record), total: stored.length });
  });
  t.mock.method(console, "warn", () => undefined);
  return { site, sibling, rows, emails, maxima, submitted, inboxReads: () => reads };
}

type Reply<T> = { status: number; data?: T; error?: { code: string; message: string; details?: Record<string, string> } };
async function call<T = unknown>(handler: typeof submit, site: string, input: {
  body?: unknown; method?: string; key?: string; actor?: { id: string; email: string; name: string }; query?: VercelRequest["query"]; address?: string; headers?: object;
} = {}): Promise<Reply<T>> {
  const token = input.actor && issueSession({ ...input.actor, scope: "cms" }).token;
  const reply: Reply<T> = { status: 200 };
  const response = {
    setHeader() { return response; },
    status(value: number) { reply.status = value; return response; },
    json(value: object) { Object.assign(reply, value); return response; }
  };
  await handler({
    method: input.method ?? (input.body ? "POST" : "GET"), query: input.query ?? {}, body: input.body, socket: { remoteAddress: input.address },
    headers: { "x-workspace": "cedar-house", "x-site": site, "content-type": "application/json",
      ...(token && { authorization: "Bearer " + token }), ...(input.key && { "idempotency-key": input.key }), ...input.headers }
  } as unknown as VercelRequest, response as unknown as VercelResponse);
  return reply;
}
const inbox = { query: { collectionId: "form-submissions" } };
const open = (fields: Record<string, unknown>, extra: object = {}) => ({ form: "custom-visit", fields, ...extra });
const agencyCall = <T>(site: string, path: string, actor: { id: string; email: string; name: string }, body?: unknown) =>
  call<T>(agency, site, { actor, body, method: body ? "PATCH" : "GET", query: { path: ["workspaces", "cedar-house", "sites", site, path] } });

test("a visitor can send to one shared website but never read it or its sibling", async (t) => {
  const { site, sibling, rows, inboxReads } = fixture(t);
  const key = randomUUID();
  const first = await call(submit, site, { body: open({ note: "Hello" }), key });
  assert.equal(first.status, 201);
  assert.deepEqual(await call(submit, site, { body: open({ note: "Hello" }), key }), first);
  const changed = await call(submit, site, { body: open({ note: "Other" }), key });
  assert.deepEqual([changed.status, changed.error?.code], [409, "submission_conflict"]);
  assert.deepEqual([rows.get(site)?.length, rows.get(sibling)], [1, undefined]);
  assert.equal(inboxReads(), 0, "intake never opens the inbox");
  assert.equal((await call(records, site, inbox)).status, 401);
  assert.equal((await call(records, site, { ...inbox, actor: P.daniel })).status, 403);
  assert.equal((await call<{ total: number }>(records, sibling, { ...inbox, actor: P.hannah })).data?.total, 0);
  assert.equal((await call<{ total: number }>(records, site, { ...inbox, actor: P.hannah })).data?.total, 1);
});

test("a message with the hidden field filled in is kept as possible spam, without email or a visitor's allowance", async (t) => {
  const { site, rows, emails } = fixture(t, { forms: { version: 1, recipients: { default: [P.hannah.email], forms: {} } } });
  const body = { ...open({ note: "Hello" }, { email: "ann@visitor.example" }), website: "https://ann.example" };
  const key = randomUUID();
  const kept = await call(submit, site, { body, key });
  assert.equal(kept.status, 201);
  assert.deepEqual(await call(submit, site, { body, key }), kept);
  const { values } = rows.get(site)![0].record;
  assert.deepEqual([rows.get(site)!.length, values.form, values.spam, values.unread, emails.length], [1, "custom-visit", "yes", "", 0]);
  assert.equal((await call(submit, site, { body: { ...body, fields: {}, email: "nope" } })).status, 400, "a person sees what to correct");

  for (let i = 0; i < 10; i++) assert.equal((await call(submit, site, { body, address: "192.0.2.77" })).status, 201);
  assert.equal((await call(submit, site, { body, address: "192.0.2.77" })).status, 429);
  assert.equal((await call(submit, site, { body: { ...body, website: "" }, address: "192.0.2.77" })).status, 201);
  assert.deepEqual([rows.get(site)!.at(-1)!.record.values.spam, emails.length], ["", 1]);
});

test("what the website says about its recording is kept beside the answers, and nothing else is", async (t) => {
  const { site, rows } = fixture(t);
  const body = open({ note: "Hello" });
  const key = randomUUID();
  const first = await call(submit, site, { body, key, query: { analytics: "unanswered" } });
  assert.equal(first.status, 201);
  assert.deepEqual(await call(submit, site, { body, key, query: { analytics: "refused" } }), first, "the visitor answered the question before trying again");
  for (const analytics of ["recorded", "nonsense", ["refused", "blocked"], undefined]) {
    assert.equal((await call(submit, site, { body, query: { analytics } as VercelRequest["query"] })).status, 201);
  }
  assert.equal((await call(submit, site, { body: { ...body, website: "https://bot.example" }, query: { analytics: "recorded" } })).status, 201);
  assert.deepEqual(rows.get(site)!.map(({ record }) => record.values.analytics), ["unanswered", "recorded", "", "", "", ""]);
});

test("where a visitor came from is kept beside the answers, and never stops them", async (t) => {
  const { site, rows } = fixture(t);
  const body = open({ note: "Hello" });
  const key = randomUUID();
  const visit = { ads: [{ source: "facebook", medium: "paid", campaign: "summer-sale", day: "2026-12-01" }], pages: ["/summer-sale", "/zu/contact"] };
  const send = (source: unknown, options: object = {}) =>
    call(submit, site, { body, headers: { "x-visit-source": source }, ...options });
  const first = await send(JSON.stringify(visit), { key });
  assert.equal(first.status, 201);
  assert.deepEqual(await send(JSON.stringify({ pages: ["/another"] }), { key }), first, "a retry from another page is the same message");
  for (const source of [undefined, "", "{", "null", "[]", ["{}"], '{"pages":[7]}', `{"pages":["/${"a".repeat(9_000)}"]}`]) {
    assert.equal((await send(source)).status, 201);
  }
  const [kept, ...others] = rows.get(site)!.map(({ record }) => record.values);
  assert.deepEqual(JSON.parse(String(kept.visitSource)), visit);
  assert.doesNotMatch(String(kept.customFields), /summer-sale/);
  assert.equal(others.length, 8);
  assert.ok(others.every(({ visitSource }) => !visitSource));
  assert.equal((await send(JSON.stringify(visit), { body: { ...body, website: "https://bot.example" } })).status, 201);
  assert.equal(rows.get(site)!.at(-1)!.record.values.visitSource || "", "");
});

test("answers without a definition or an email are kept as sent, within their limits", async (t) => {
  const { site, rows, submitted } = fixture(t);
  const fields = { companySize: 12.5, "Preferred days": ["Mon", 2, false], agree: false, empty: "", nothing: null, note: "a\nb <i>" };
  assert.equal((await call(submit, site, { body: open(fields) })).status, 201);
  const { values, publishStatus } = rows.get(site)![0].record;
  assert.equal(publishStatus, "not_published");
  assert.deepEqual([values.form, values.email, values.submittedBy, values.unread, values.formRevision], ["custom-visit", "", "Form respondent", "yes", ""]);
  assert.deepEqual(JSON.parse(String(values.customFields)), { formLabel: "Visit", fields: [
    { key: "companySize", label: "Company size", value: 12.5 }, { key: "Preferred days", label: "Preferred days", value: ["Mon", 2, false] },
    { key: "agree", label: "Agree", value: false }, { key: "empty", label: "Empty", value: "" }, { key: "nothing", label: "Nothing", value: "" },
    { key: "note", label: "Note", value: "a\nb <i>" }
  ] });
  assert.equal(submitted[0].undefined, true);

  const numbered = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, index) => ["f" + index, "x"]));
  assert.equal((await call(submit, site, { body: open(numbered(40)) })).status, 201);
  for (const body of [
    open(numbered(41)), open({ note: "x".repeat(5001) }), open({ note: ["x".repeat(3000), "x".repeat(3000)] }), open({ note: { nested: 1 } }),
    open({ note: [["x"]] }), open({ note: "\u0000" }), open({ note: "\ud800" }), open({ constructor: "x" }), open({ ["k".repeat(65)]: "x" }), open({}),
    open({ note: "x" }, { email: "nope" }), open({ note: "x" }, { name: 4 }), open({ note: "x" }, { extra: 1 }), { form: "custom-visit", fields: ["x"] }
  ]) {
    const { status, error } = await call(submit, site, { body });
    assert.deepEqual([status, error?.code], [400, "validation_error"], JSON.stringify(body).slice(0, 90));
  }
  const large = await call(submit, site, { body: open({ a: "é".repeat(4000), b: "é".repeat(4500) }) });
  assert.deepEqual([large.status, large.error?.code], [413, "submission_too_large"]);
  assert.equal((await call(submit, site, { body: open({ note: "x" }, { revision: "old" }) })).status, 404, "a revision always needs its definition");
  assert.equal(rows.get(site)?.length, 2);
});

test("an open form takes pasted characters the database stores, and names the field that has ones it can't", async (t) => {
  const { site, rows } = fixture(t);
  const pasted = "soft\u000Bbreak, page\u000Cbreak, \u0002, O\u0092Brien";
  assert.equal((await call(submit, site, { body: open({ message: pasted, list: [pasted] }, { name: "O\u0092Brien" }) })).status, 201);
  const { values } = rows.get(site)!.at(-1)!.record;
  assert.equal(values.submittedBy, "O\u0092Brien");
  assert.equal(JSON.parse(String(values.customFields)).fields[0].value, pasted);

  for (const [body, field, message] of [
    [open({ yourNote: "a\u0000b" }), "fields.yourNote", "Your note has characters that can't be used. Type it again."],
    [open({ note: ["ok", "\udc00"] }), "fields.note", "Note has characters that can't be used. Type it again."],
    [open({ note: "x" }, { name: "a\u0000b" }), "name", "The name has characters that can't be used. Type it again."]
  ] as const) {
    const { status, error } = await call(submit, site, { body });
    assert.deepEqual([status, error?.message, error?.details], [400, message, { [field]: message }]);
  }
});

test("an open form can send the person's email and name among its answers", async (t) => {
  const { site, rows } = fixture(t);
  const contact = async (fields: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
    assert.equal((await call(submit, site, { body: open(fields, extra) })).status, 201);
    const { values } = rows.get(site)!.at(-1)!.record;
    return [values.email, values.submittedBy, JSON.parse(String(values.customFields)).fields.length];
  };
  assert.deepEqual(await contact({ email: " buyer@example.test ", Name: "Naledi", guests: 2 }), ["buyer@example.test", "Naledi", 3]);
  assert.deepEqual(await contact({ email: "other@example.test" }, { email: "a@example.test", name: "Ada" }), ["a@example.test", "Ada", 1]);
  assert.deepEqual(await contact({ email: "call me", name: "two\nlines" }), ["", "Form respondent", 2]);
  assert.deepEqual(await contact({ email: ["a@example.test"], name: 4 }), ["", "Form respondent", 2]);
  for (const key of ["emailAddress", "Email address", "your-email", "E-mail", "contact_email"]) assert.equal((await contact({ [key]: "lee@example.test" }))[0], "lee@example.test", key);
  for (const key of ["friendEmail", "email-2", "Email 2", "Почта друга (email)"]) {
    assert.equal((await contact({ email: "", [key]: "friend@example.test", "email me": true }))[0], "", `${key} is only an answer`);
  }
  assert.equal((await contact({ workEmail: "a@example.test", personalEmail: "b@example.test" }))[0], "", "nothing says which one to answer");
  assert.equal((await contact({ workEmail: "a@example.test", email: "b@example.test" }))[0], "b@example.test");
});

test("a stored definition takes over from the open rules without a rebuild", async (t) => {
  const { site, rows, submitted } = fixture(t, { forms: { version: 1, definitions: [
    { id: "custom-visit", label: "Visit us", fields: [{ key: "day", label: "Day", type: "text", required: true }] },
    { id: "custom-old", label: "Old", fields: [], enabled: false }
  ] } });
  const missing = await call(submit, site, { body: open({}, { email: "a@example.test" }) });
  assert.equal(missing.error?.details?.["fields.day"], "Day is required.");
  assert.equal((await call(submit, site, { body: open({ day: "Mon" }) })).status, 400, "a defined form needs an email");
  assert.equal((await call(submit, site, { body: { form: "custom-old", fields: { a: "x" } } })).status, 404);
  assert.equal((await call(submit, site, { body: open({ day: "Mon" }, { email: "a@example.test" }) })).status, 201);
  assert.match(String(rows.get(site)![0].record.values.customFields), /"formLabel":"Visit us"/);
  assert.deepEqual([submitted[0].undefined, submitted[0].defined], [false, ["custom-visit", "custom-old"]]);
});

test("a form with no definition takes as many people as any other form", async (t) => {
  const { site, rows, maxima } = fixture(t, { hosted: true });
  assert.equal((await call(submit, site, { body: open({ note: "x" }), address: "192.0.2.1" })).status, 201);
  const undefinedForm = maxima.splice(0);
  assert.equal((await call(submit, site, { body: { form: "newsletter", email: "a@example.test" }, address: "192.0.2.1" })).status, 201);
  assert.deepEqual([undefinedForm, maxima], [[80, 1000], [80, 5, 1000]]);
  // A school's enrolment morning: everyone on one connection, then the rest of town.
  for (let i = 0; i < 119; i++) assert.equal((await call(submit, site, { body: open({ note: "x" }), address: i < 40 ? "192.0.2.1" : "198.51.100." + i })).status, 201);
  assert.equal(rows.get(site)?.length, 121);
});

test("hosted websites use the shared request limits, and a spent email allowance still stores", async (t) => {
  let allowed: (maximum: number) => boolean = () => true;
  const { site, rows, emails, maxima } = fixture(t, {
    hosted: true, allow: (maximum) => allowed(maximum), forms: { version: 1, recipients: { default: [P.hannah.email], forms: {} } }
  });
  assert.equal((await call(submit, site, { body: open({ note: "x" }), address: "192.0.2.9" })).status, 201);
  assert.deepEqual(maxima, [80, 1000, 100]);
  assert.equal(emails.length, 1);
  // Past the limit, on a server where nothing can keep the submission for a summary: one email says to look in Source.
  allowed = (maximum) => maximum !== 100;
  const contact = { form: "contact", name: "Naledi", email: "naledi@example.test", message: "Do you have a table for ten?" };
  assert.equal((await call(submit, site, { body: contact })).status, 201);
  assert.equal(rows.get(site)![1].record.values.unread, "yes");
  assert.deepEqual([emails.length, emails.at(-1)!.subject], [2, "More form submissions from Form site are in Source"]);
  allowed = (maximum) => maximum !== 100 && maximum !== 1;
  assert.equal((await call(submit, site, { body: contact })).status, 201);
  assert.equal(emails.length, 2, "and says it once");
  allowed = (maximum) => maximum !== 1000;
  assert.equal((await call(submit, site, { body: contact })).status, 429);
  assert.equal(rows.get(site)?.length, 3);
});

test("a submission whose stored answer got lost on the way still reaches the client, once", async (t) => {
  const { site, rows, emails } = fixture(t, { loseAnswer: true, forms: { version: 1, recipients: { default: [P.hannah.email], forms: {} } } });
  const key = randomUUID();
  const body = open({ note: "Hello" }, { email: "lee@example.test" });
  for (let i = 0; i < 2; i++) assert.equal((await call(submit, site, { body, key })).status, 201);
  assert.deepEqual([rows.get(site)?.length, emails.length, emails[0].reply_to], [1, 1, "lee@example.test"]);
});

test("everyone on a form's own list gets the full answers, and nobody else does", async (t) => {
  const finance = "finance@example.test";
  const { site, emails } = fixture(t, { forms: { version: 1, recipients: {
    default: [P.hannah.email, P.daniel.email], forms: { "custom-quiet": [], "custom-finance": [finance] }
  } } });
  await call(submit, site, { body: open({ note: "<img src=x>\nPrivate" }, { name: "Lee" }) });
  const to = (address: string) => emails.find((mail) => mail.to[0] === address)!;
  assert.equal(emails.length, 2);
  assert.match(to(P.hannah.email).html, /&lt;img src=x&gt;<br>Private/);
  assert.match(to(P.hannah.email).text, new RegExp(`workspaces/cedar-house/${site}#forms/`));
  // Someone who can't open the inbox gets the same answers without the link.
  assert.match(to(P.daniel.email).text, /Lee[^]*Private/);
  assert.doesNotMatch(to(P.daniel.email).text, /#forms|Source/);
  emails.length = 0;
  await call(submit, site, { body: { form: "custom-finance", email: "lee@example.test", fields: { invoice: "INV-7" } } });
  assert.deepEqual(emails.map((mail) => [mail.to[0], mail.reply_to]), [[finance, "lee@example.test"]]);
  assert.match(emails[0].text, /Invoice: INV-7/);
  emails.length = 0;
  await call(submit, site, { body: { form: "custom-quiet", fields: { note: "x" } } });
  assert.equal(emails.length, 0);
  // The link follows the person's access. The answers follow the list.
  const responders = `WORKSPACE_CEDAR_HOUSE__SITE_${site.replaceAll("-", "_").toUpperCase()}_FORM_RESPONDERS`;
  process.env[responders] = P.daniel.email;
  await call(submit, site, { body: open({ note: "Second" }) });
  assert.match(to(P.daniel.email).text, /Second[^]*#forms/);
  emails.length = 0;
  delete process.env[responders];
  await call(submit, site, { body: open({ note: "Third" }) });
  assert.match(to(P.daniel.email).text, /Third/);
  assert.doesNotMatch(to(P.daniel.email).text, /#forms/);
});

test("a missing migration refuses clearly without hiding the CMS", async (t) => {
  const options: Options = { rejectSubmit: "PGRST202" };
  const { site } = fixture(t, options);
  assert.equal((await call(submit, site, { body: open({ note: "x" }), key: randomUUID() })).error?.code, "forms_not_installed");
  const list = await call<CmsCollectionSummary[]>(collections, site, { actor: P.hannah });
  assert.equal(list.status, 200);
  const forms = list.data!.find(({ id }) => id === "form-submissions")!;
  assert.deepEqual([forms.count, Boolean(forms.unavailable)], [0, true]);
  assert.ok(list.data!.some(({ id }) => id === "page-settings"));
  assert.equal((await agencyCall(site, "usage", P.hannah)).error?.code, "forms_not_installed");
  // The settings still open without the count. Switching forms off needs it.
  assert.deepEqual((await agencyCall<SiteFeatureSettings>(site, "features", P.hannah)).data?.inUse, {});
  assert.deepEqual((({ status, error }) => [status, error?.code])(await agencyCall(site, "features", P.hannah, { features: [] })),
    [503, "capability_use_unavailable"]);
  options.rejectSubmit = "XX000";
  const failed = await call(submit, site, { body: open({ note: "x" }) });
  assert.deepEqual([failed.status, failed.error?.code], [503, "forms_unavailable"]);
  assert.doesNotMatch(JSON.stringify(failed), /secret/);
});

test("asset checks never load a shared inbox", async (t) => {
  const { site, inboxReads } = fixture(t);
  await withWorkspace({ headers: { "x-workspace": "cedar-house", "x-site": site } }, true, () => referencedAssetUrls(["https://a.example.test/x.png"]));
  assert.equal(inboxReads(), 0);
});

test("old answer snapshots read back unchanged and new ones allow numbers and lists", () => {
  const old = JSON.stringify({ formLabel: "Tour request", fields: [
    { key: "groupSize", label: "Group size", value: "12" }, { key: "agree", label: "Agree", value: true },
    { key: "day", label: "Day", value: "mon", optionLabel: "Monday" }
  ] });
  assert.equal(normalizeAnswerSnapshot(old), old);
  const field = (index: number) => ({ key: "Field " + index, label: "Field", value: [index, "x", false] });
  const wide = (count: number) => JSON.stringify({ formLabel: "Open", fields: Array.from({ length: count }, (_, index) => field(index)) });
  assert.equal(normalizeAnswerSnapshot(wide(40)), wide(40));
  for (const bad of [wide(41), ...["x".repeat(5001), null, { a: 1 }, [["x"]]].map((value) =>
    JSON.stringify({ formLabel: "Open", fields: [{ key: "a", label: "A", value }] }))]) {
    assert.throws(() => normalizeAnswerSnapshot(bad), { code: "validation" });
  }
});

test("site administrators edit form settings with a version check, and nobody else sees them", async (t) => {
  const { site, sibling } = fixture(t);
  const prefix = `WORKSPACE_CEDAR_HOUSE__SITE_${site.replaceAll("-", "_").toUpperCase()}_`;
  process.env[prefix + "PLATFORM_FORMS"] = JSON.stringify([{ id: "custom-env", label: "From setup", fields: [] }]);
  const read = await agencyCall<SiteFormSettings>(site, "forms", P.hannah);
  assert.deepEqual(read.data, {
    version: 0, definitions: [{ id: "custom-env", label: "From setup", fields: [] }], recipients: { default: [], forms: {} },
    seen: [{ id: "contact", count: 2, lastAt: "2026-12-01T10:00:00.000Z" }]
  });
  process.env[prefix + "FORM_INBOX"] = JSON.stringify({ contact: "operator@example.test" });
  const inherited = await agencyCall<SiteFormSettings>(site, "forms", P.hannah);
  assert.deepEqual([inherited.data?.environmentInbox, inherited.data?.recipients], [true, { default: [], forms: {} }]);
  assert.doesNotMatch(JSON.stringify(inherited.data), /operator@/);
  assert.equal((await agencyCall(site, "forms", P.daniel)).status, 403);
  assert.equal((await agencyCall(site, "forms", P.daniel, { expectedVersion: 0, definitions: [] })).status, 403);
  assert.equal((await agencyCall(site, "usage", P.daniel)).status, 403);

  const recipients = { default: ["Owner@Example.test", "owner@example.test"], forms: { "custom-visit": [] } };
  const saved = await agencyCall<SiteFormSettings>(site, "forms", P.hannah, { expectedVersion: 0, recipients });
  assert.deepEqual([saved.data?.version, saved.data?.recipients], [1, { default: ["owner@example.test"], forms: { "custom-visit": [] } }]);
  assert.equal(saved.data?.environmentInbox, undefined, "stored addresses replace the environment's");
  assert.equal(saved.data?.definitions[0].id, "custom-env", "saving addresses leaves the inherited definitions alone");
  assert.equal((await agencyCall(site, "forms", P.hannah, { expectedVersion: 0, recipients })).error?.code, "forms_changed");
  const definitions = [{ id: "custom-visit", label: "Visit", revision: "ignored", enabled: false, fields: [{ key: "day", label: "Day", type: "text" }] }];
  const defined = await agencyCall<SiteFormSettings>(site, "forms", P.hannah, { expectedVersion: 1, definitions });
  assert.deepEqual(defined.data?.definitions, [{ id: "custom-visit", label: "Visit", fields: [{ key: "day", label: "Day", type: "text" }], enabled: false }]);
  assert.deepEqual(defined.data?.recipients, saved.data?.recipients);

  const refused = async (body: object) => assert.equal((await agencyCall(site, "forms", P.hannah, { expectedVersion: 2, ...body })).status, 422, JSON.stringify(body));
  await refused({});
  await refused({ definitions: [{ id: "tour", label: "Tour", fields: [] }] });
  await refused({ definitions: [{ id: OTHER_FORMS_ID, label: "Other", fields: [] }] });
  await refused({ recipients: { default: ["nope"], forms: {} } });
  await refused({ recipients: { default: ["a@x.test,b@x.test"], forms: {} } });
  await refused({ recipients: { default: Array.from({ length: 6 }, (_, index) => `p${index}@x.test`), forms: {} } });
  await refused({ recipients: { default: [], forms: { unknown: [] } } });
  await refused({ recipients: { default: [], forms: { [OTHER_FORMS_ID]: [] } } });

  assert.deepEqual((await agencyCall<SiteFormSettings>(sibling, "forms", P.hannah)).data?.version, 0);
  assert.doesNotMatch(JSON.stringify(await call(workspaces, site, { actor: P.hannah })), /owner@example\.test|"forms":\{/);
  assert.deepEqual((await agencyCall(site, "usage", P.hannah)).data, { records: 4, bytes: 900, submissions: 8000 });
  assert.equal((await agencyCall(site, "features", P.hannah, { features: ["forms", "analytics"] })).status, 200);
  for (const feature of ["commerce", "auth"]) assert.equal((await agencyCall(site, "features", P.hannah, { features: ["forms", "analytics", feature] })).status, 503);
  // This database can't install a shop, so the saved features stay as they were.
  assert.deepEqual((await agencyCall<{ features: string[] }>(site, "features", P.hannah)).data?.features, ["forms", "analytics"]);
});

test("a form with messages is neither deleted nor switched off with the feature", async (t) => {
  const options: Options = { seen: "custom-trade" };
  const { site } = fixture(t, options);
  const trade = { id: "custom-trade", label: "Trade account", fields: [] };
  const visit = { id: "custom-visit", label: "Visit", fields: [] };
  const save = (expectedVersion: number, definitions: object[]) =>
    agencyCall<SiteFormSettings>(site, "forms", P.hannah, { expectedVersion, definitions });
  const features = (list: string[] | null) => agencyCall<SiteFeatureSettings>(site, "features", P.hannah, { features: list });
  const refusal = ({ status, error }: Reply<unknown>) => [status, error?.code, error?.message];
  assert.equal((await save(0, [trade, visit])).status, 200);
  assert.deepEqual(refusal(await save(1, [visit])),
    [409, "form_in_use", "“Trade account” still has messages. Delete them first."]);
  assert.equal((await save(1, [{ ...trade, enabled: false }, visit])).status, 200, "turning it off keeps its messages");
  assert.equal((await save(2, [{ ...trade, enabled: false }])).status, 200, "a form without messages is deleted");

  // Two forms: one with a definition and messages, one with messages only.
  options.seen = "custom-old";
  assert.deepEqual((await agencyCall<SiteFeatureSettings>(site, "features", P.hannah)).data?.inUse, { forms: 2 });
  for (const list of [[], null]) {
    assert.deepEqual(refusal(await features(list)),
      [409, "capability_in_use", "This site still has 2 forms. Remove them before you switch this off."]);
  }
  assert.deepEqual((await agencyCall<SiteFeatureSettings>(site, "features", P.hannah)).data?.features, ["forms"]);
  // Only people who can switch features see what they hold.
  assert.deepEqual((await agencyCall<SiteFeatureSettings>(site, "features", P.daniel)).data?.inUse, {});
});
