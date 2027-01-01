import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import type { Availability, Booking, BookingAvailability, BookingPlacement, BusyTime, FormDefinition } from "../../contracts/forms/index.js";
import { addDays, busyTime, parseBooking, takeFirstFree } from "../../contracts/forms/index.js";
import { sampleAgency, SAMPLE_PEOPLE as P } from "../../domains/agency/sample.js";
import type { CmsCollectionSummary, CmsRecord } from "../../domains/cms-schema/index.js";
import { setAgencyStoreForTests } from "../../services/agency/service.js";
import type { SiteFormSettings } from "../../services/agency/site-forms.js";
import { MemoryAgencyStore } from "../../services/agency/store.js";
import { issueSession } from "../../services/auth/sessions.js";
import agency from "../cms/agency/[...path].js";
import bookings from "../cms/bookings.js";
import booking from "../cms/bookings/[recordId].js";
import collections from "../cms/collections.js";
import availability from "./availability.js";
import definitions from "./definitions.js";
import submit from "./submit.js";

const tasting = {
  id: "custom-tasting", label: "Tasting booking", fields: [{ key: "phone", label: "Phone", type: "text", required: true }],
  availability: {
    type: "sessions", closed: [], opens: 60, closes: 120,
    times: [{ id: "evening", days: [1, 2, 3, 4, 5, 6, 7], from: "18:00", to: "19:30", slots: 6 }]
  } satisfies Availability
};
const at = (days: number) => `${addDays(new Date().toISOString().slice(0, 10), days)}T18:00`;

/** Room and locking are proved against PostgreSQL in integration/bookings.sql. This stand-in follows the same results. */
function fixture(t: TestContext, options: { installed?: boolean; emailFails?: boolean } = {}) {
  const original = process.env;
  process.env = {
    NODE_ENV: "test", SOURCE_SHARED_CMS: "1", AGENCY_SUPABASE_URL: "https://shared.invalid", AGENCY_SUPABASE_SERVICE_ROLE_KEY: "fixture",
    AUTH_SECRET: "fixture-auth-secret-that-is-long-enough", CMS_ORIGIN: "https://source.example.test",
    EMAIL_PROVIDER: "resend", EMAIL_FROM: "forms@example.test", RESEND_API_KEY: "fixture"
  };
  t.after(() => {
    setAgencyStoreForTests(undefined);
    process.env = original;
  });
  const doc = sampleAgency();
  const cedar = doc.workspaces.find(({ key }) => key === "cedar-house")!;
  const site = `booking-${randomUUID().slice(0, 8)}`;
  cedar.sites.push({ slug: site, name: "Form site", createdAt: cedar.createdAt, features: ["forms"],
    forms: { version: 1, definitions: [tasting], timeZone: "UTC" } as unknown as (typeof cedar.sites)[number]["forms"] });
  const store = new MemoryAgencyStore(doc);
  setAgencyStoreForTests(store);

  const rows = new Map<string, { receipt: string; record: CmsRecord }>();
  const emails: { to: string[]; subject: string; text: string }[] = [];
  const actors: (string | null)[] = [];
  const taken = (except?: string): BusyTime[] => [...rows].flatMap(([id, { record }]) => {
    const held = parseBooking(record.values.booking);
    return held && held.status !== "cancelled" && id !== except ? [busyTime(held)] : [];
  });
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const input = JSON.parse(String(init.body));
    if (String(url).startsWith("https://api.resend.com")) {
      if (options.emailFails) return Response.json({}, { status: 500 });
      emails.push(input);
      return Response.json({ id: "sent" });
    }
    const name = String(url).split("/").at(-1);
    if (name === "consume_request_limit") return Response.json(true);
    if (name === "source_cms") return Response.json({ records: {}, generation: 0, revision: "initial", deletions: [] });
    if (name === "source_form_submit") {
      const previous = rows.get(input.input.id);
      assert.equal(input.input.record, undefined, "a booking is never stored without taking its time");
      return Response.json(previous ? previous.receipt === input.input.receipt ? "duplicate" : "conflict" : "missing");
    }
    if (name === "source_forms") {
      if (input.operation === "get") return Response.json({ records: [...rows].filter(([id]) => input.input.ids.includes(id)).map(([, { record }]) => record) });
      if (input.operation === "seen") return Response.json([]);
      return Response.json(input.operation === "count" ? rows.size : { records: [...rows.values()].map(({ record }) => record), total: rows.size });
    }
    assert.equal(name, "source_bookings");
    if (options.installed === false) return Response.json({ code: "PGRST202", message: "no function" }, { status: 404 });
    actors.push(input.actor_id);
    const { candidates, id, receipt, record } = input.input as { id: string; receipt: string; record: CmsRecord } & BookingPlacement;
    if (input.operation === "busy") return Response.json(taken());
    const save = (next: Booking, values = rows.get(id)!.record) => {
      const saved = { ...values, modifiedAt: new Date().toISOString(), values: { ...values.values, booking: JSON.stringify(next) } };
      rows.set(id, { receipt: rows.get(id)?.receipt ?? receipt, record: saved });
      return saved;
    };
    if (input.operation === "book" || input.operation === "add") {
      if (rows.has(id)) return Response.json({ result: rows.get(id)!.receipt === receipt ? "duplicate" : "conflict" });
      const next = takeFirstFree({ booking: JSON.parse(String(record.values.booking)), candidates }, taken());
      return Response.json(next ? { result: "created", record: save(next, record) } : { result: "full" });
    }
    if (!rows.has(id)) return Response.json({ result: "missing" });
    if (input.operation === "cancel") return Response.json({ result: "saved", record: save({ ...parseBooking(rows.get(id)!.record.values.booking)!, status: "cancelled" }) });
    const next = takeFirstFree(input.input, taken(id));
    return Response.json(next ? { result: "saved", record: save(next) } : { result: "full" });
  });
  t.mock.method(console, "warn", () => undefined);
  return { site, rows, emails, actors, store };
}

type Reply<T> = { status: number; data?: T; error?: { code: string; message: string; details?: Record<string, string> } };
type Person = { id: string; email: string; name: string };
async function call<T = CmsRecord>(handler: typeof submit, site: string, input: { body?: unknown; method?: string; key?: string; url?: string; actor?: Person; query?: VercelRequest["query"] } = {}) {
  const reply: Reply<T> = { status: 200 };
  const response = {
    setHeader() { return response; },
    status(value: number) { reply.status = value; return response; },
    json(value: object) { Object.assign(reply, value); return response; }
  };
  await handler({
    method: input.method ?? (input.body ? "POST" : "GET"), url: input.url, query: input.query ?? {}, body: input.body, socket: { remoteAddress: randomUUID() },
    headers: { "x-workspace": "cedar-house", "x-site": site, "content-type": "application/json",
      ...(input.actor && { authorization: "Bearer " + issueSession({ ...input.actor, scope: "cms" }).token }), ...(input.key && { "idempotency-key": input.key }) }
  } as unknown as VercelRequest, response as unknown as VercelResponse);
  return reply;
}
const revision = async (site: string) => (await call<FormDefinition>(definitions, site, { query: { form: tasting.id } })).data!.revision;
const request = async (site: string, people: number, extra: object = {}) => ({
  form: tasting.id, revision: await revision(site), name: "Lindiwe Khumalo", email: "lindiwe@example.test", fields: { phone: "082" },
  booking: { start: at(1), people }, ...extra
});

test("visitors share a session until it is full, and only see how much is taken", async (t) => {
  const { emails, rows, site } = fixture(t);
  const key = randomUUID();
  const body = await request(site, 4);
  assert.equal((await call(submit, site, { body, key })).status, 201);
  assert.equal((await call(submit, site, { body, key })).status, 201, "a retry is the same booking");
  assert.equal(rows.size, 1);
  assert.deepEqual(emails.map(({ to }) => to[0]), ["lindiwe@example.test"]);
  assert.match(emails[0].subject, /^Your booking is confirmed: /);
  assert.match(emails[0].text, /Time: 18:00 to 19:30\nPeople: 4/);

  const full = await call(submit, site, { body: await request(site, 3, { email: "late@example.test" }) });
  assert.deepEqual([full.status, full.error?.code], [409, "booking_full"]);
  assert.equal(emails.length, 1);

  const { data } = await call<BookingAvailability>(availability, site, { query: { form: tasting.id } });
  assert.deepEqual(data?.busy, [{ resource: "evening", start: at(1), until: at(1).replace("18:00", "19:30"), amount: 4 }]);
  assert.doesNotMatch(JSON.stringify(data), /Lindiwe|082/);
  assert.equal((await call(availability, site, { query: { form: "custom-other" } })).status, 404);
});

test("a booking needs a time the form offers and a name", async (t) => {
  const { rows, site } = fixture(t);
  for (const [extra, field] of [
    [{ booking: undefined }, "booking.start"], [{ booking: { start: at(1) } }, "booking.people"], [{ booking: { start: at(1), people: 7 } }, "booking.people"],
    [{ booking: { start: at(-1), people: 1 } }, "booking.start"], [{ booking: { start: at(1).replace("18", "17"), people: 1 } }, "booking.start"], [{ name: "" }, "name"]
  ] as const) {
    const { error, status } = await call(submit, site, { body: await request(site, 1, extra) });
    assert.equal(status, 400, field);
    assert.ok(error?.details?.[field], `${field}: ${JSON.stringify(error)}`);
  }
  assert.equal(rows.size, 0);
});

test("a day another API process has just closed can't be booked", async (t) => {
  const { site, store } = fixture(t);
  const body = await request(site, 1);
  const { doc, version } = (await store.read())!;
  const next = structuredClone(doc);
  const forms = next.workspaces.find(({ key }) => key === "cedar-house")!.sites.find(({ slug }) => slug === site)!.forms!;
  forms.definitions = [{ ...tasting, availability: { ...tasting.availability, closed: [{ date: at(1).slice(0, 10) }] } }] as typeof forms.definitions;
  assert.ok(await store.write(next, version));
  assert.equal((await call(submit, site, { body, url: "/api/forms/submit" })).status, 400);
});

test("administrators add, move and cancel bookings, and the visitor hears about each", async (t) => {
  const { actors, emails, rows, site } = fixture(t);
  const desk = { form: tasting.id, name: "Thabo", email: "thabo@example.test", booking: { start: at(1), people: 6 } };
  assert.equal((await call(bookings, site, { body: desk })).status, 401);
  assert.equal((await call(bookings, site, { body: desk, actor: P.daniel })).status, 403);
  const added = await call(bookings, site, { body: desk, actor: P.hannah });
  assert.equal(added.status, 201, JSON.stringify(added.error));
  assert.equal(added.data?.values.unread, "", "nobody needs to be told about their own entry");
  const id = added.data!.id;
  const change = (body: object, actor: Person = P.hannah, recordId = id) => call(booking, site, { actor, body, query: { recordId } });

  assert.equal((await call(bookings, site, { body: { ...desk, name: "Next" }, actor: P.hannah })).error?.code, "booking_full");
  assert.equal((await change({ action: "cancel" }, P.daniel)).status, 403);
  assert.equal(parseBooking((await change({ action: "move", booking: { start: at(2), people: 6 } })).data?.values.booking)?.start, at(2));
  assert.equal((await call(bookings, site, { body: { ...desk, name: "Next", email: "" }, actor: P.hannah })).status, 201, "the first time is free again");
  assert.equal(parseBooking((await change({ action: "cancel" })).data?.values.booking)?.status, "cancelled");
  assert.equal(rows.size, 2, "a cancelled booking stays in the records");
  assert.deepEqual(emails.map(({ subject }) => subject.split(":")[0]), ["Your booking is confirmed", "Your booking has moved", "Your booking is cancelled"]);
  assert.ok(actors.every(Boolean), "the database checks each administrator again");
  assert.equal((await change({ action: "cancel" }, P.hannah, randomUUID())).status, 404);
  assert.equal((await change({ action: "other" })).status, 400);
});

test("adding the same booking again after a lost answer books it once", async (t) => {
  const { emails, rows, site } = fixture(t);
  const desk = { id: randomUUID(), form: tasting.id, name: "Thabo", email: "thabo@example.test", booking: { start: at(1), people: 2 } };
  const add = (body: object) => call(bookings, site, { body, actor: P.hannah });
  const first = await add(desk);
  const again = await add(desk);
  assert.equal(first.status, 201, JSON.stringify(first.error));
  assert.deepEqual([again.status, again.data?.id], [201, first.data!.id]);
  assert.equal((await add({ ...desk, name: "Someone else" })).error?.code, "booking_exists");
  assert.equal((await add({ ...desk, id: "1" })).error?.code, "invalid_key");
  assert.equal(rows.size, 1);
  assert.equal(first.data?.values.analytics, "desk", "it never came through the website, so analytics didn't miss it");
  assert.equal(emails.length, 1);
});

test("a booking stands when its email can't be sent", async (t) => {
  const failing = fixture(t, { emailFails: true });
  assert.equal((await call(submit, failing.site, { body: await request(failing.site, 1) })).status, 201);
  assert.equal(failing.rows.size, 1);
});

test("a server without the bookings update keeps the inbox and says what is missing", async (t) => {
  const { site } = fixture(t, { installed: false });
  const refused = await call(submit, site, { body: await request(site, 1) });
  assert.deepEqual([refused.status, refused.error?.code], [503, "bookings_not_installed"]);
  const { data } = await call<CmsCollectionSummary[]>(collections, site, { actor: P.hannah });
  const inbox = data?.find(({ id }) => id === "form-submissions");
  assert.deepEqual([inbox?.bookings?.timeZone, inbox?.bookings?.forms[0].id], ["UTC", tasting.id]);
});

test("changing when people can book keeps the form's revision, and the time zone is checked", async (t) => {
  const { site } = fixture(t);
  const path = (body?: object) => call<SiteFormSettings>(agency, site, { actor: P.hannah, body, method: body ? "PATCH" : "GET", query: { path: ["workspaces", "cedar-house", "sites", site, "forms"] } });
  const before = await revision(site);
  const changed = [{ ...tasting, availability: { ...tasting.availability, closed: [{ date: at(1).slice(0, 10) }] } }];
  const saved = await path({ expectedVersion: 1, definitions: changed, timeZone: "Africa/Johannesburg" });
  assert.equal(saved.status, 200, JSON.stringify(saved.error));
  assert.equal(saved.data?.timeZone, "Africa/Johannesburg");
  assert.equal(await revision(site), before, "a page that is already open can still send");
  assert.equal((await path({ expectedVersion: 2, timeZone: "Mars/Base" })).status, 422);
  assert.equal((await path({ expectedVersion: 2, definitions: [{ ...tasting, availability: { ...tasting.availability, times: [] } }] })).status, 422);
});
