import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { mock } from "node:test";
import { sampleAgency, SAMPLE_PEOPLE } from "../src/domains/agency/sample.ts";
import { dispatch } from "../src/http/dispatch.ts";

// A busy day and a flood, through real HTTP requests, the API and SQL. Only the
// PostgREST transport and the email provider are stand-ins. Nothing leaves this machine.
const [socket, database] = process.argv.slice(2);
assert.match(socket, /^\/tmp\/source-shared\.[a-zA-Z0-9]+$/);
const query = sql => execFileSync("psql", ["-X", "-qAt", "-h", socket, "-U", "fixture", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", database],
  { input: sql, encoding: "utf8", stdio: "pipe", maxBuffer: 64 * 1024 * 1024 }).trim();
const literal = value => value == null ? "null" : "'" + String(value).replaceAll("'", "''") + "'";
let emails = [];
let refuse = () => false;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const target = new URL(url);
  if (target.hostname === "127.0.0.1") return realFetch(url, init);
  if (target.hostname === "api.resend.com") {
    const mail = JSON.parse(init.body);
    if (refuse(mail)) return Response.json({ name: "rate_limit_exceeded" }, { status: 429 });
    emails.push(mail);
    return Response.json({ id: "sent" });
  }
  assert.equal(target.origin, "https://shared.invalid");
  const json = result => new Response(result, { headers: { "Content-Type": "application/json" } });
  if (target.pathname === "/rest/v1/agency_documents") {
    return json(query("select jsonb_agg(jsonb_build_object('version',version,'document',document)) from public.agency_documents where id='agency';"));
  }
  const args = Object.entries(JSON.parse(init.body)).map(([name, value]) =>
    `${name}=>${literal(value && typeof value === "object" ? JSON.stringify(value) : value)}`);
  try {
    return json(query(`set role service_role; select to_json(public.${target.pathname.split("/").at(-1)}(${args.join(",")}));`));
  } catch (error) {
    return Response.json({ code: /ERROR:\s+([A-Z0-9]{5}):/.exec(error.stderr)?.[1] ?? "XX000", message: "Refused" }, { status: 400 });
  }
};
const cron = "local-fixture-automation-credential-1234";
Object.assign(process.env, {
  SOURCE_SHARED_CMS: "1", AGENCY_SUPABASE_URL: "https://shared.invalid", AGENCY_SUPABASE_SERVICE_ROLE_KEY: "fixture",
  AUTH_SECRET: "fixture-auth-secret", CMS_ORIGIN: "https://source.example.test", CRON_SECRET: cron,
  EMAIL_PROVIDER: "resend", EMAIL_FROM: "forms@example.test", RESEND_API_KEY: "fixture"
});
mock.method(console, "warn", () => undefined);

const owner = SAMPLE_PEOPLE.hannah.email;
// Neither uses the platform. Finance only gets the finance form.
const desk = "desk@example.test";
const finance = "finance@example.test";
const doc = sampleAgency();
const site = doc.workspaces.find(({ key }) => key === "cedar-house").sites.find(({ slug }) => slug === "journal");
site.features = ["forms"];
site.config = { ...site.config, email: { from: "Journal <hello@journal.example>", replyTo: "team@journal.example" } };
const quiet = doc.workspaces.find(({ key }) => key === "cedar-house").sites.find(({ slug }) => slug === "shop");
quiet.features = ["forms"];
const directory = recipients => {
  site.forms = quiet.forms = { version: 1, recipients: { default: recipients, forms: { "custom-finance": [finance] } } };
  query(`update public.agency_documents set document=${literal(JSON.stringify(doc))}, version=version+1 where id='agency';`);
};
directory([owner, desk]);

const server = createServer(dispatch);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const url = `http://127.0.0.1:${server.address().port}/api`;
// Every other person uses a form nobody set up in the platform.
const enquiry = index => index % 2
  ? { form: "custom-enrolment", name: `Visitor ${index}`, email: `visitor${index}@people.example`, fields: { phone: `+27 82 555 ${index}`, message: `Can I book for ${index} people?` } }
  : contact(index);
const contact = index => ({ form: "contact", name: `Visitor ${index}`, email: `visitor${index}@people.example`, phone: `+27 82 555 ${index}`, message: `Can I book for ${index} people?` });
async function submit(body, slug = "journal") {
  const response = await realFetch(url + "/forms/submit", {
    method: "POST", headers: { "Content-Type": "application/json", "x-workspace": "cedar-house", "x-site": slug, "Idempotency-Key": randomUUID() }, body: JSON.stringify(body)
  });
  assert.equal(response.status, 201, await response.text());
}
async function check() {
  const response = await realFetch(url + "/cron/automations", { headers: { Authorization: "Bearer " + cron } });
  assert.equal(response.status, 200);
  const { data } = await response.json();
  assert.equal(data.formEmails.errors, 0);
  return data.formEmails.submissions;
}
const to = address => emails.filter(mail => mail.to[0] === address);
const waiting = () => Number(query("select count(*) from source_private.form_emails;"));
const over = () => query("update source_private.form_emails set due=now();");
const settle = async (done) => { for (let i = 0; i < 400 && !done(); i++) await new Promise(resolve => setImmediate(resolve)); };

try {
  // 1. A radio advert: 126 people in a few minutes.
  mock.timers.enable({ apis: ["setTimeout"] });
  for (let index = 1; index <= 126; index++) await submit(enquiry(index));
  assert.deepEqual([to(owner).length, to(desk).length, waiting()], [100, 100, 52]);
  for (const address of [owner, desk]) {
    for (const [index, mail] of to(address).entries()) {
      assert.equal(mail.reply_to, `visitor${index + 1}@people.example`);
      assert.match(mail.text, new RegExp(`Can I book for ${index + 1} people`));
      assert.equal(mail.text.includes("#forms/"), address === owner, "only someone who can open the inbox gets the link");
    }
  }
  assert.equal(new Set(to(owner).map(mail => mail.headers["X-Entity-Ref-ID"])).size, 100);
  // One of the people who has to wait wrote to finance.
  await submit({ form: "custom-finance", name: "Payer", email: "payer@people.example", fields: { invoice: "INV-7" } });
  assert.equal(waiting(), 53);
  // Three minutes after the 101st, without any other request or a schedule. The email service refuses the
  // first try, and the same wait tries again a minute later.
  emails = [];
  over();
  mock.timers.tick(180_000);
  await settle(() => false);
  assert.equal(emails.length, 0);
  let refused = 0;
  refuse = () => ++refused <= 3;
  mock.timers.tick(1_000);
  await settle(() => query("select count(*) from source_private.form_emails where attempts=1 and lease is null;") === "53");
  assert.deepEqual([refused, emails.length], [3, 0]);
  over();
  mock.timers.tick(61_000);
  mock.timers.reset();
  await settle(() => emails.length === 3 && !waiting());
  assert.deepEqual([to(owner).length, to(desk).length, waiting()], [1, 1, 0]);
  assert.equal(to(finance).length, 1);
  assert.equal(to(finance)[0].reply_to, "payer@people.example");
  assert.match(to(finance)[0].text, /^Form: Finance\n[^]*INV-7/);
  assert.doesNotMatch(to(finance)[0].text, /Visitor/);
  for (const [summary] of [to(owner), to(desk)]) {
    assert.doesNotMatch(summary.text, /Payer|INV-7/);
    assert.equal(summary.subject, `26 more form submissions from ${site.name}`);
    assert.equal(summary.reply_to, "team@journal.example");
    for (let index = 101; index <= 126; index++) {
      for (const answer of Object.values(contact(index)).slice(1)) assert.ok(summary.text.includes(answer) && summary.html.includes(answer), answer);
    }
  }
  assert.equal(await check(), 0, "nobody is told twice");

  // 2. The email service refuses for a while. The person past the limit waits, and goes out alone with a reply address.
  emails = [];
  await submit(enquiry(127));
  over();
  refuse = mail => mail.to[0] === owner;
  assert.equal(await check(), 1);
  assert.deepEqual([to(owner).length, to(desk).length, waiting()], [0, 1, 1]);
  refuse = () => false;
  assert.equal(await check(), 0, "not again before its minute is over");
  over();
  assert.equal(await check(), 1);
  assert.deepEqual([to(owner).length, to(desk).length, waiting(), to(owner)[0].reply_to], [1, 1, 0, "visitor127@people.example"]);

  // On a quiet website without a schedule, the next visitor's request sends what a cut-off sender left behind.
  emails = [];
  await submit(enquiry(1), "shop");
  query(`insert into source_private.form_emails(workspace,site,submission,recipient,due)
    select workspace,site,id,${literal(owner)},now() from source_private.form_submissions where site='shop';`);
  await submit(enquiry(2), "shop");
  await settle(() => !waiting());
  assert.deepEqual([to(owner).map(mail => mail.reply_to), waiting()], [["visitor1@people.example", "visitor2@people.example", "visitor1@people.example"], 0]);

  // 3. Someone is taken off the list during the wait.
  emails = [];
  await submit(enquiry(128));
  directory([owner]);
  over();
  assert.equal(await check(), 1);
  assert.deepEqual([to(owner).length, to(desk).length, waiting()], [1, 0, 0]);

  // 4. A flood: 900 long messages at once. Nobody is left out, and the number of emails stays small.
  emails = [];
  query(`insert into source_private.form_submissions(workspace,site,id,payload)
    select 'cedar-house','journal','flood-'||n,jsonb_build_object('id','flood-'||n,'createdAt','2026-12-31T10:00:00.'||lpad(n::text,3,'0')||'Z','values',
      jsonb_build_object('form','contact','submissionId','flood-'||n,'submittedBy','Robot '||n,'email','robot'||n||'@flood.example','message',repeat('spam ',1000)))
    from generate_series(1,900) n;
    insert into source_private.form_emails(workspace,site,submission,recipient,due)
    select 'cedar-house','journal','flood-'||n,${literal(owner)},now() from generate_series(1,900) n;`);
  assert.equal(await check(), 900);
  assert.equal(waiting(), 0);
  assert.ok(emails.length <= 16, `${emails.length} emails`);
  const everything = emails.map(({ html }) => html).join("");
  for (let index = 1; index <= 900; index++) assert.ok(everything.includes(`Robot ${index}<`) || everything.includes(`Robot ${index},`), `Robot ${index}`);
  for (const { html } of emails) assert.ok(Buffer.byteLength(html) < 100_000);
  console.log(`Passed 126 enquiries in a rush, a refusing email service, a removed recipient and a flood of 900 in ${emails.length} emails`);
} finally {
  server.close();
}
