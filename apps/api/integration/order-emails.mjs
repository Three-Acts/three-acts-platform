import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { mock } from "node:test";
import { paymentNoticePath, paymentSignatureHeader, signPaymentMessage, websitePaymentPaths } from "../src/contracts/commerce/website-payments.ts";
import { sampleAgency, SAMPLE_PEOPLE } from "../src/domains/agency/sample.ts";
import { signSessionToken } from "../src/domains/auth/server/index.ts";
import { dispatch } from "../src/http/dispatch.ts";

// What a sale sends, through real HTTP requests, signed payment messages, the
// API and SQL. Only the PostgREST transport, the payment provider and the email
// provider are stand-ins. Nothing leaves this machine.
const [socket, database] = process.argv.slice(2);
assert.match(socket, /^\/tmp\/source-shared\.[a-zA-Z0-9]+$/);
const query = sql => execFileSync("psql", ["-X", "-qAt", "-h", socket, "-U", "fixture", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", database],
  { input: sql, encoding: "utf8", stdio: "pipe" }).trim();
const literal = value => value == null ? "null" : "'" + String(value).replaceAll("'", "''") + "'";

/** Answers as Resend does: one email per key, and 409 when a known key comes with other content. */
const mailbox = { sent: [], tries: [], keys: new Map(), refuse: () => false, loseAnswer: () => false };
function resend(init) {
  const mail = { ...JSON.parse(init.body), key: new Headers(init.headers).get("Idempotency-Key") };
  mailbox.tries.push(mail);
  if (mailbox.refuse(mail)) return Response.json({ name: "rate_limit_exceeded" }, { status: 429 });
  const known = mail.key && mailbox.keys.get(mail.key);
  if (known && known !== init.body) return Response.json({ name: "invalid_idempotent_request" }, { status: 409 });
  if (!known) mailbox.sent.push(mail);
  if (mail.key) mailbox.keys.set(mail.key, init.body);
  if (mailbox.loseAnswer(mail)) throw new TypeError("fetch failed");
  return Response.json({ id: "sent" });
}
/** The queue's operation that fails next, once. */
let failing;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const target = new URL(url);
  if (target.hostname === "127.0.0.1") return realFetch(url, init);
  if (target.hostname === "api.resend.com") return resend(init);
  assert.equal(target.origin, "https://shared.invalid");
  const json = result => new Response(result || "null", { headers: { "Content-Type": "application/json" } });
  if (target.pathname === "/rest/v1/agency_documents") {
    if (init.method === "GET") return json(query("select jsonb_agg(jsonb_build_object('version',version,'document',document)) from public.agency_documents where id='agency';"));
    const { version, document } = JSON.parse(init.body);
    return json(query(`update public.agency_documents set document=${literal(JSON.stringify(document))},version=${version}
      where id='agency' and version=${version - 1} returning jsonb_build_array(jsonb_build_object('version',version));`) || "[]");
  }
  if (failing && JSON.parse(init.body).operation === failing) {
    failing = undefined;
    return Response.json({ code: "XX000", message: "Down" }, { status: 503 });
  }
  const args = Object.entries(JSON.parse(init.body)).map(([name, value]) =>
    `${name}=>${literal(value && typeof value === "object" ? JSON.stringify(value) : value)}`);
  try {
    return json(query(`set role service_role; select to_json(public.${target.pathname.split("/").at(-1)}(${args.join(",")}));`));
  } catch (error) {
    const [, code, message] = /ERROR:\s+([A-Z0-9]{5}): (.*)/.exec(error.stderr) ?? [];
    return Response.json({ code: code ?? "XX000", message: message ?? "Refused" }, { status: code?.startsWith("PT") ? Number(code.slice(2)) : 400 });
  }
};
const cron = "fixture-worker-secret-of-32-characters";
const paymentSecret = "fixture-payment-secret-for-shop-website";
const prefix = "WORKSPACE_CEDAR_HOUSE__SITE_SHOP_";
const daniel = SAMPLE_PEOPLE.daniel.email;
Object.assign(process.env, {
  SOURCE_SHARED_CMS: "1", AGENCY_SUPABASE_URL: "https://shared.invalid", AGENCY_SUPABASE_SERVICE_ROLE_KEY: "fixture",
  AUTH_SECRET: "fixture-auth-secret", CMS_ORIGIN: "https://source.example.test", CRON_SECRET: cron,
  EMAIL_PROVIDER: "resend", EMAIL_FROM: "Agency <mail@agency.example>", RESEND_API_KEY: "fixture",
  [prefix + "PAYMENT_PROVIDER"]: "website", [prefix + "PAYMENT_SITE_SECRET"]: paymentSecret,
  // May read this site's form submissions, and still can't open its orders.
  [prefix + "FORM_RESPONDERS"]: daniel
});
for (const method of ["warn", "info", "error"]) mock.method(console, method, () => undefined);

const session = person => signSessionToken({ sub: person.id, email: person.email, name: person.name, scope: "cms", ttlSeconds: 600 }, process.env.AUTH_SECRET).token;
const [owner, admin, editor] = [SAMPLE_PEOPLE.cameron, SAMPLE_PEOPLE.hannah, SAMPLE_PEOPLE.daniel].map(session);

// The website, which holds the payments.
const account = { provider: "fixture", mode: "live", fingerprint: "fixture" };
const payments = new Map();
const website = createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const input = JSON.parse(Buffer.concat(chunks).toString());
  if (request.url === websitePaymentPaths.start) {
    const { attemptId, amountMinor, currency } = input;
    payments.set(attemptId, { attemptId, amountMinor, currency, status: "pending", reference: "pay_" + attemptId, redirectUrl: "https://pay.example.test/x" });
  }
  const reply = JSON.stringify(request.url === websitePaymentPaths.describe
    ? { ...account, methods: ["card"], currencies: { zar: { min: 50, max: 99_999_999 } } }
    : { account, payment: payments.get(input.attemptId) ?? null });
  response.setHeader(paymentSignatureHeader, await signPaymentMessage(paymentSecret,
    { kind: "reply", request: request.headers[paymentSignatureHeader], status: 200, site: "cedar-house/shop", body: reply }));
  response.end(reply);
});
const server = createServer(dispatch);
for (const each of [website, server]) {
  each.listen(0, "127.0.0.1");
  await once(each, "listening");
}
const doc = sampleAgency();
const shopSite = doc.workspaces.find(({ key }) => key === "cedar-house").sites.find(({ slug }) => slug === "shop");
shopSite.siteUrl = `http://127.0.0.1:${website.address().port}`;
// The agency's own label. Buyers see the published Site name instead.
shopSite.name = "Website";
shopSite.features = ["auth", "commerce", "forms"];
query(`update public.agency_documents set document=${literal(JSON.stringify(doc))}, version=version+1 where id='agency';`);

async function call(method, path, { token, body, headers, status = 200 } = {}) {
  const response = await realFetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
    method, body: body && JSON.stringify(body),
    headers: { "Content-Type": "application/json", "x-workspace": "cedar-house", "x-site": "shop", ...headers, ...(token && { Authorization: "Bearer " + token }) }
  });
  const result = await response.json();
  assert.equal(response.status, status, `${method} ${path} ${JSON.stringify(result)}`);
  return result.ok ? result.data : result.error;
}
const site = "/cms/agency/workspaces/cedar-house/sites/shop";
async function configure(changes, options = {}) {
  const { version } = await call("GET", site + "/config", { token: admin });
  return call("PATCH", site + "/config", { token: admin, body: { expectedVersion: version, ...changes }, ...options });
}

let buyers = 0;
/** Fills in the checkout and pays at the website. Nobody has told the API yet. */
async function pay(buyer = {}, billed = true, method = "domestic") {
  const name = `Buyer ${++buyers}`;
  const address = { name, address: "12 Loop Street", city: "Cape Town", postalCode: "8001", country: "ZA" };
  const { payment } = await call("POST", "/shop/checkout", { status: 201, headers: { "Idempotency-Key": randomUUID() }, body: {
    lines: [{ slug: "mug", quantity: 2 }], customer: { name, email: `buyer${buyers}@people.example`, phone: "+27 82 555 0143", ...buyer },
    paymentMethod: "card", shipping: { ...address, method }, ...(billed && { billing: address }), notes: "The bell doesn't work"
  } });
  payments.set(payment.attemptId, { ...payments.get(payment.attemptId), status: "paid", redirectUrl: undefined });
  return payment.attemptId;
}
async function notice(attemptId) {
  const body = { attemptId, reference: "pay_" + attemptId };
  const signature = await signPaymentMessage(paymentSecret, { kind: "website", path: paymentNoticePath, site: "cedar-house/shop", body: JSON.stringify(body) });
  return call("POST", paymentNoticePath.replace("/api", ""), { body, headers: { [paymentSignatureHeader]: signature } });
}
const to = address => mailbox.sent.filter(mail => mail.to[0] === address);
const pending = () => Number(query("select count(*) from source_private.automation_events where state='pending';"));
const states = () => query("select coalesce(string_agg(state,',' order by state),'') from source_private.automation_events where destination like '@%' and created_at > now()-interval '1 hour';");
async function until(done, what) {
  for (let i = 0; i < 500; i++) {
    if (done()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.fail(`${what}: ${JSON.stringify({ sent: mailbox.sent.length, tries: mailbox.tries.length, pending: pending() })}`);
}
/** Long enough for an email that shouldn't exist. */
const quiet = () => new Promise(resolve => setTimeout(resolve, 400));
const reset = () => { Object.assign(mailbox, { sent: [], tries: [], refuse: () => false, loseAnswer: () => false }); query("delete from source_private.automation_events;"); };
const due = () => query("update source_private.automation_events set due=now() where state='pending';");
const scheduled = path => call("GET", path, { token: cron });

const hannah = SAMPLE_PEOPLE.hannah.email;
const desk = "desk@example.test";
try {
  // A shop with one product, priced with VAT included.
  await call("PATCH", site + "/features", { token: admin, body: { features: ["auth", "commerce", "forms"] } });
  const schema = query("select schema_name from source_private.shops where workspace='cedar-house' and site='shop';");
  const product = { title: "Stoneware <mug>", slug: "mug", sku: "MUG-01", price: 575, currency: "ZAR", inventory: 500, availability: "in_stock" };
  query(`insert into ${schema}.products(slug,sku,title,price,currency,inventory,availability,publish_status,published_data)
    values('mug','MUG-01',${literal(product.title)},575,'ZAR',500,'in_stock','published',${literal(JSON.stringify(product))});`);
  await configure({ shop: { currency: "ZAR", vatRate: 0.15, pricesIncludeVat: true,
    shipping: { domesticCountry: "ZA", delivery: true, domestic: 99, international: 300, freeOverInclVat: null, collection: 0 } } });

  // The website's own name, published.
  const settings = await call("POST", "/cms/collections/site-settings/records", { token: admin, body: { values: { siteName: 'Cedar "&" Clay' } } });
  const [queued] = await call("POST", "/cms/collections/site-settings/status", { token: admin, body: { recordIds: [settings.id], publishStatus: "queued_to_publish" } });
  await call("POST", "/cms/publish", { token: admin, body: { reviewed: [{ collectionId: "site-settings", id: queued.id, modifiedAt: queued.modifiedAt }] } });

  // 1. Nothing set up: the buyer hears from the shop, by the name on its website, within the same moment.
  await notice(await pay());
  await until(() => mailbox.sent.length === 1 && !pending(), "a first sale");
  const [first] = mailbox.sent;
  assert.deepEqual(first.to, ["buyer1@people.example"]);
  const saved = JSON.parse(query(`select to_jsonb(o) from ${schema}.orders o;`));
  assert.deepEqual([first.from, first.subject], ['"Cedar & Clay" <mail@agency.example>', 'Your order from Cedar "&" Clay']);
  assert.equal(first.reply_to, undefined);
  assert.doesNotMatch(first.text, /Reply to this email/, "an answer would reach the agency");
  for (const amount of ["2 ", "R1,150.00", "R99.00", `Includes VAT of R${saved.tax_total.toFixed(2)}`, "R1,249.00"]) assert.ok(first.text.includes(amount) && first.html.includes(amount), amount);
  assert.equal(saved.total, 1249);
  assert.ok(first.text.includes(saved.order_number) && first.text.includes("12 Loop Street\nCape Town, 8001\nSouth Africa"));
  assert.ok(first.html.includes("Stoneware &lt;mug&gt;") && !first.html.includes("<mug>"));

  // 2. The client's own administrator sets it up. An editor can't, and an alert needs an address.
  const orderEmails = {
    confirmation: { on: true, message: "We pack on Fridays.", replyTo: "help@cedar.example" },
    alert: { on: true, recipients: [hannah, desk, daniel] }
  };
  await call("PATCH", site + "/config", { token: editor, status: 403, body: { expectedVersion: 1, orderEmails } });
  await configure({ orderEmails: { ...orderEmails, alert: { on: true, recipients: [] } } }, { status: 422 });
  assert.deepEqual((await configure({ orderEmails })).orderEmails, orderEmails);

  // 3. The same payment is reported again and again, also at the same time. Everyone hears once.
  reset();
  const attempt = await pay();
  await Promise.all([notice(attempt), notice(attempt), notice(attempt)]);
  await notice(attempt);
  await call("GET", `/shop/checkout/status?attempt=${attempt}`, { status: 200 }).catch(() => undefined);
  await until(() => mailbox.sent.length === 4 && !pending(), "four addresses");
  await quiet();
  assert.equal(mailbox.sent.length, 4);
  const [confirmation] = to("buyer2@people.example");
  assert.equal(confirmation.reply_to, "help@cedar.example");
  assert.match(confirmation.text, /We pack on Fridays\.[\s\S]*Reply to this email/);
  // The shop's addresses all get the whole order. The link is only for who can open orders in Source.
  for (const address of [hannah, desk, daniel]) {
    const [mail] = to(address);
    assert.equal(mail.reply_to, "buyer2@people.example");
    assert.equal(mail.subject, "New order: R1,249.00 from Buyer 2");
    assert.match(mail.text, /buyer2@people\.example\n\+27 82 555 0143[\s\S]*12 Loop Street[\s\S]*The bell doesn't work/);
    assert.equal(/source\.example\.test\/workspaces\/cedar-house\/shop#ecommerce\/orders\/[0-9a-f-]{36}/.test(mail.text), address === hannah);
  }

  // 4. Every other way a payment is confirmed: staff's check, staff's close that finds it paid, and the schedule.
  const confirmed = {
    "staff's check": id => call("POST", "/finance/reconcile", { token: admin, body: { attemptId: id } }),
    "staff's close": id => call("POST", "/finance/resolve", { token: admin, status: 409, body: { attemptId: id, action: "close_unpaid" } }),
    "the scheduled check": async id => {
      query(`update ${schema}.finance_checkout_attempts set created_at=now()-interval '10 minutes' where id='${id}';`);
      assert.equal((await scheduled("/cron/payments")).paid, 1);
    }
  };
  for (const [name, confirm] of Object.entries(confirmed)) {
    reset();
    await confirm(await pay());
    await until(() => mailbox.sent.length === 4 && !pending(), name);
  }

  // 5. The email service is down. The order stands, and each email arrives once when it is back.
  reset();
  mailbox.refuse = () => true;
  const during = await pay();
  await notice(during);
  await until(() => mailbox.tries.length === 4, "refused");
  await quiet();
  assert.equal(query(`select payment_status from ${schema}.orders where payment_attempt_id='${during}';`), "paid");
  assert.equal(pending(), 4);
  assert.equal((await scheduled("/cron/payments")).actions.delivered, 0, "not again before its minute is over");
  mailbox.refuse = () => false;
  due();
  assert.equal((await scheduled("/cron/payments")).actions.delivered, 4, "the payment check sends them too");
  assert.equal((await scheduled("/cron/automations")).delivered, 0);
  assert.deepEqual([mailbox.sent.length, new Set(mailbox.tries.map(({ key }) => key)).size], [4, 4], "one key per email, however often it is tried");

  // 5b. No schedule at all: the request itself tries once more, after a refusal and after a database that didn't answer.
  const sleep = globalThis.setTimeout;
  globalThis.setTimeout = (run, ms, ...rest) => ms === 61_000 ? sleep(() => { due(); run(); }, 100) : sleep(run, ms, ...rest);
  for (const [name, breakOnce] of [
    ["one refusal", () => { mailbox.refuse = mail => { if (!mail.to[0].startsWith("buyer")) return false; mailbox.refuse = () => false; return true; }; }],
    ["a lost claim", () => { failing = "claim"; }],
    ["a lost finish", () => { failing = "finish"; }]
  ]) {
    reset();
    breakOnce();
    await notice(await pay());
    await until(() => mailbox.sent.length === 4 && !pending(), name);
    assert.equal(failing, undefined);
  }
  globalThis.setTimeout = sleep;

  // 6. It was sent and only the answer got lost. The next try is recognised as the same email.
  reset();
  mailbox.loseAnswer = mail => mail.to[0].startsWith("buyer");
  await notice(await pay());
  await until(() => mailbox.sent.length === 4 && pending() === 1, "a lost answer");
  mailbox.loseAnswer = () => false;
  due();
  await scheduled("/cron/automations");
  assert.deepEqual([mailbox.sent.length, pending(), states()], [4, 0, "delivered,delivered,delivered,delivered"]);

  // 7. Forms are busy, with an action of their own in the same queue, and the agency's other setting is broken. Neither holds up a buyer.
  reset();
  process.env[prefix + "SITE_AUTOMATIONS"] = JSON.stringify([{
    id: "desk", label: "Enquiry", event: "form.submitted", form: "contact", fields: ["email"], action: { type: "email", to: desk, subject: "Enquiry" }
  }]);
  for (let index = 1; index <= 120; index++) {
    await call("POST", "/forms/submit", { status: 201, headers: { "Idempotency-Key": randomUUID() },
      body: { form: "contact", name: `Visitor ${index}`, email: `visitor${index}@people.example`, message: "Hello" } }).catch(error => { if (!/429/.test(error.message)) throw error; });
  }
  assert.ok(pending() >= 100);
  await notice(await pay());
  await until(() => to(`buyer${buyers}@people.example`).length === 1, "a sale on a busy day");
  await until(() => !pending(), "the rest");
  process.env[prefix + "SITE_AUTOMATIONS"] = "{broken";
  reset();
  await notice(await pay());
  await until(() => mailbox.sent.length === 4, "a broken setting");
  delete process.env[prefix + "SITE_AUTOMATIONS"];

  // 8. Off means off, also for what was still waiting.
  reset();
  mailbox.refuse = () => true;
  await notice(await pay());
  await until(() => mailbox.tries.length === 4, "refused");
  await quiet();
  mailbox.refuse = () => false;
  await configure({ orderEmails: { ...orderEmails, confirmation: { on: false }, alert: { on: false, recipients: [desk] } } });
  due();
  assert.equal((await scheduled("/cron/automations")).blocked, 4);
  await notice(await pay());
  await quiet();
  assert.equal(mailbox.sent.length, 0);
  await configure({ orderEmails });

  // 9. A test payment is nobody's sale.
  reset();
  account.mode = "test";
  await notice(await pay());
  await quiet();
  assert.equal(mailbox.tries.length, 0);
  account.mode = "live";

  // 10. A failed email can be sent again by the agency, and goes out at once.
  mailbox.refuse = mail => mail.to[0] === desk;
  await notice(await pay());
  await until(() => mailbox.sent.length === 3, "the others");
  await quiet();
  query("update source_private.automation_events set state='failed', lease=null where state='pending';");
  mailbox.refuse = () => false;
  const { events } = await call("GET", "/cms/activity", { token: owner });
  assert.doesNotMatch(JSON.stringify(events), /@|buyer|TA-/i, "the activity names nobody");
  await call("POST", "/cms/activity", { token: owner, body: { id: events.find(({ status }) => status === "failed").id } });
  await until(() => to(desk).length === 1, "sent again");

  // 11. Names can't break out of a header or the page.
  reset();
  query(`update ${schema}.products set title='Mug';`);
  await notice(await pay({ name: "Ann\"<b>, \u2028Bcc: all@example.test" }));
  await until(() => mailbox.sent.length === 4, "an odd name");
  const [odd] = to(hannah);
  assert.doesNotMatch(odd.subject, /[\r\n\u2028]/);
  assert.ok(odd.html.includes("Ann&quot;&lt;b&gt;") && !odd.html.includes("<b>,"));
  // 12. A shop with only a delivery fee doesn't ask for a billing address, and still delivers.
  reset();
  await configure({ shop: { currency: "ZAR", vatRate: 0.15, pricesIncludeVat: true, shipping: { domesticCountry: "ZA", domestic: 99, international: 300, freeOverInclVat: null, collection: 0 } } });
  await notice(await pay({}, false));
  await until(() => mailbox.sent.length === 4, "a delivery fee alone");
  assert.match(to(desk)[0].text, /Delivery: R99\.00[\s\S]*Delivery address:\nBuyer/);
  // 13. A shop that delivers also hands orders over. Neither email of one speaks of delivery.
  reset();
  await configure({ shop: { currency: "ZAR", vatRate: 0.15, pricesIncludeVat: true, shipping: { domesticCountry: "ZA", delivery: true, offerCollection: true, domestic: 99, international: 300, freeOverInclVat: null, collection: 0 } } });
  await notice(await pay({}, false, "collection"));
  await until(() => mailbox.sent.length === 4, "a collected order");
  const [toBuyer] = to(`buyer${buyers}@people.example`);
  assert.match(toBuyer.text, /Collection:\nWe’ll contact you when your order is ready/);
  assert.match(to(desk)[0].text, /Collection:\nDon’t ship this order/);
  for (const { text } of [toBuyer, to(desk)[0]]) assert.doesNotMatch(text, /Delivery|12 Loop Street/);
  console.log("Passed order emails: once per sale however it is confirmed, retries, lost answers, a busy queue, switches, links and test payments");
} finally {
  server.close();
  website.close();
}
