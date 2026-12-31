// Things that only show under weight: `node pressure.mjs <what...>`.
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { blueprints } from "./blueprints.mjs";
import { Person, Simulation, uuid, wait } from "./client.mjs";
import * as steps from "./scenarios.mjs";
const lab = process.env.LAB_DIR, folder = `${lab}/runs/pressure`;
mkdirSync(folder, { recursive: true });
const stamp = Date.now().toString(36).slice(-4);
const calm = { network: "fibre", visitorNetwork: "fibre", agencyNetwork: "fibre", clicks: "once" };
async function site(id, name) {
  const sim = new Simulation({ id: `${id}${stamp}`, blueprint: blueprints.find((entry) => entry.name === name), mood: calm, logFile: `${folder}/steps.jsonl` });
  sim.number = 700 + id.charCodeAt(0);
  const owner = new Person(sim, { name: "agency", address: "10.255.0.3" });
  await owner.signIn("owner@agency.example");
  return steps.setUp(sim, owner);
}
const timed = async (work) => { const before = Date.now(); const result = await work(); return [Date.now() - before, result]; };
const spread = (list) => { const sorted = [...list].sort((a, b) => a - b); return { median: sorted[Math.floor(sorted.length / 2)], p95: sorted[Math.floor(sorted.length * 0.95)], worst: sorted.at(-1) }; };
const fault = (name, value) => value === undefined ? rmSync(`${lab}/${name}`, { force: true }) : writeFileSync(`${lab}/${name}`, value);
const items = "/cms/collections/custom-stories/records";
const story = (i) => ({ title: `Story ${i}`, slug: `story-${i}`, body: `Paragraph ${i}. `.repeat(120), desk: "news" });

const work = {
  /** A newspaper with thousands of stories. */
  async large(sim) {
    const { editor, admin } = sim;
    const seen = {};
    for (const size of [1000, 2000, 3000]) {
      const [ms, result] = await timed(() => editor.call("POST", "/cms/collections/custom-stories/import", { body: { rows: Array.from({ length: 1000 }, (_, i) => story(size + i)) } }));
      sim.check(`Importing up to ${size} stories works`, result.status < 300, result.error);
      const saves = [];
      const { records } = await editor.must("GET", `${items}?limit=5`);
      for (const row of records) saves.push((await timed(() => editor.must("PUT", `${items}/${row.id}`, { body: { expectedModifiedAt: row.modifiedAt, record: { ...row, values: { ...row.values, title: row.values.title + "!" } } } })))[0]);
      const [list] = await timed(() => editor.must("GET", `${items}?limit=100`));
      const [search] = await timed(() => editor.must("GET", `${items}?limit=100&search=Story%2012`));
      seen[size] = { import: ms, save: spread(saves), list, search };
    }
    const { total } = await editor.must("GET", items);
    sim.check("Every imported story is there", total === 3000, total);
    const all = [];
    for (let offset = 0; offset < total; offset += 500) all.push(...(await editor.must("GET", `${items}?limit=500&offset=${offset}`)).records);
    sim.check("Paging misses nothing", new Set(all.map(({ id }) => id)).size === total, new Set(all.map(({ id }) => id)).size);
    const ids = all.map(({ id }) => id), reviewed = [];
    const [queued, queueResult] = await timed(async () => { for (let i = 0; i < ids.length; i += 500) { const answer = await admin.call("POST", "/cms/collections/custom-stories/status", { body: { recordIds: ids.slice(i, i + 500), publishStatus: "queued_to_publish" } }); if (answer.status !== 200) return answer; reviewed.push(...answer.data.map((row) => ({ collectionId: "custom-stories", id: row.id, modifiedAt: row.modifiedAt }))); } });
    if (queueResult) sim.check("Three thousand stories can be queued", false, queueResult.error);
    const { environments } = await admin.must("GET", "/cms/publishing");
    const [publish, result] = await timed(() => admin.call("POST", "/cms/publish", { body: { target: "production", version: environments.production.version, reviewed } }));
    sim.check("And published in one go", result.status === 200, [result.status, result.error]);
    const visitor = steps.visitorOf(sim);
    let live = 0, offset = 0;
    const [read] = await timed(async () => { for (;;) { const page = await visitor.must("GET", `/content/collections/custom-stories/records?limit=500&offset=${offset}`); live += page.records.length; offset += page.records.length; if (!page.records.length || offset >= page.total) break; } });
    sim.check("Visitors get all of them", live === total, { live, total });
    return { ...seen, queued, publish, readEverything: read };
  },
  /** Thirty people typing into one website. */
  async crowd(sim) {
    const { editor, admin } = sim;
    const made = [];
    for (let i = 0; i < 30; i++) made.push(await editor.must("POST", items, { body: { values: story(i) } }));
    const times = [], answers = {};
    await Promise.all(made.map(async (first, n) => {
      let row = first;
      const person = (n % 2 ? editor : admin);
      for (let i = 0; i < 8; i++) {
        const [ms, result] = await timed(() => person.call("PUT", `${items}/${row.id}`, { body: { expectedModifiedAt: row.modifiedAt, record: { ...row, values: { ...row.values, title: `Person ${n} save ${i}` } } } }));
        times.push(ms); const key = `${result.status} ${result.error?.code ?? ""}`; answers[key] = (answers[key] ?? 0) + 1;
        if (result.status === 200) row = result.data;
        await wait(400);
      }
      const now = await person.must("GET", `${items}/${row.id}`);
      sim.check("The last save is what is stored", now.values.title === row.values.title && now.values.title.endsWith("save 7"), now.values.title);
    }));
    sim.check("Nobody is turned away", Object.keys(answers).length === 1, answers);
    return { answers, ...spread(times) };
  },
  /** An agency where many websites are set up and changed at the same moment. */
  async agency(sim) {
    const answers = {}, times = [];
    await Promise.all(Array.from({ length: 24 }, async (_, i) => {
      for (let n = 0; n < 3; n++) {
        const [ms, result] = await timed(() => sim.owner.with({ name: `colleague ${i}` }).once("POST", `${sim.base}/projects`, { body: { name: `P ${i} ${n}`, slug: `p-${i}-${n}` } }));
        times.push(ms); const key = `${result.status} ${result.error?.code ?? ""}`; answers[key] = (answers[key] ?? 0) + 1;
      }
    }));
    sim.check("Unrelated settings don't get in each other's way", !Object.keys(answers).some((key) => /conflict/.test(key)), answers);
    return { answers, ...spread(times) };
  },
  /** Everyone in one building, or on one mobile network, shares an address. */
  async "one-address"(sim) {
    const visitor = steps.visitorOf(sim).with({ address: "102.65.1.1" });
    const count = async (n, work) => { const all = {}; await Promise.all(Array.from({ length: n }, async (_, i) => { const { status } = await work(i); all[status] = (all[status] ?? 0) + 1; })); return all; };
    return {
      "240 people open the booking page": await count(240, () => visitor.call("GET", "/forms/availability?form=custom-booking")),
      "100 people send a form": await count(100, (i) => visitor.call("POST", "/forms/submit", { body: { form: "contact", name: "A", email: `a${i}@school.example`, message: "Hi" } })),
      "100 people sign in": await count(100, (i) => visitor.call("POST", "/auth/sign-in", { body: { email: `a${i}@school.example`, password: "wrong", scope: "shop" } }))
    };
  },
  /** Staff close a day while visitors have the booking page open. Each API process keeps the settings for a few seconds. */
  async closing(sim) {
    const path = `${sim.siteBase}/forms`, { revision } = await steps.visitorOf(sim).must("GET", "/forms/definitions?form=custom-booking");
    const answers = {};
    for (let i = 0; i < 12; i++) {
      const date = new Date(Date.now() + (20 + i) * 864e5).toISOString().slice(0, 10);
      await Promise.all([1, 2, 3].map(() => steps.visitorOf(sim).call("GET", "/forms/availability?form=custom-booking")));
      const current = await sim.admin.must("GET", path);
      await sim.admin.must("PATCH", path, { body: { expectedVersion: current.version, definitions: current.definitions.map((entry) => entry.availability ? { ...entry, availability: { ...entry.availability, closed: [...entry.availability.closed ?? [], { date }] } } : entry) } });
      for (let n = 0; n < 3; n++) {
        const { status } = await steps.visitorOf(sim, 10 + i * 3 + n).call("POST", "/forms/submit", { body: { form: "custom-booking", revision, name: "Bo", email: `bo${i}-${n}@visitor.example`, fields: { notes: "" }, booking: { start: `${date}T19:00`, people: 2 } } });
        answers[status] = (answers[status] ?? 0) + 1;
      }
    }
    sim.check("Nobody books a day that was just closed", !answers[201], answers);
    return answers;
  },
  /** The email service, the hosting and the database stop, one after another. */
  async outages(sim) {
    const { admin, editor, owner } = sim;
    const seen = {}, note = (name, { status, error }) => { seen[name] = `${status} ${error?.code ?? ""} ${error?.message ?? ""}`.trim(); };
    const row = await editor.must("POST", items, { body: { values: story(1) } });
    const visitor = steps.visitorOf(sim, 5), key = uuid();
    sim.outage = true;
    try {
      fault("email-outage", "1");
      const sent = await visitor.call("POST", "/forms/submit", { headers: { "idempotency-key": key }, body: { form: "contact", name: "Ann", email: "ann@visitor.example", message: "Hi" } });
      note("form while email is down", sent);
      sim.check("A message is kept when email is down", sent.status === 201, sent.error);
      const invited = await owner.call("POST", `${sim.base}/invitations`, { body: { email: `late@${sim.key}.example`, role: "editor" } }); note("invitation while email is down", invited);
      fault("email-outage");
      const again = await owner.call("POST", `${sim.base}/invitations`, { body: { email: `late@${sim.key}.example`, role: "editor" } }); note("invitation afterwards", again);
      sim.check("The person can be invited again afterwards", again.status < 300, again.error);

      fault("build-behaviour", "outage");
      note("publishing settings while hosting is down", await admin.call("GET", "/cms/publishing"));
      note("deploy while hosting is down", await admin.call("POST", "/deploy", { body: { target: "production" } }));
      const saved = await editor.call("PUT", `${items}/${row.id}`, { body: { expectedModifiedAt: row.modifiedAt, record: { ...row, values: { ...row.values, title: "Hosting is down" } } } });
      note("save while hosting is down", saved);
      sim.check("Editing goes on while the hosting is down", saved.status === 200, saved.error);
      fault("build-behaviour", "fail");
      sim.expected = new Map([[row.id, { collection: "custom-stories", values: saved.data.values }]]);
      const failed = await steps.publish(sim, admin, [row.id]);
      seen["a build that fails"] = failed.status?.state;
      sim.check("A failed build is reported as failed", failed.live === false && !failed.unconfirmed, failed.status);
      fault("build-behaviour");
      const retry = await admin.must("GET", "/cms/publishing");
      const deploy = await admin.call("POST", "/deploy", { body: { target: "production", version: retry.environments.production.version } });
      sim.check("The next build works", deploy.status === 200, deploy.error);

      fault("database-outage", "1");
      const down = [["editor saves", await editor.call("PUT", `${items}/${row.id}`, { body: { expectedModifiedAt: saved.data.modifiedAt, record: saved.data } })], ["visitor sends a form", await visitor.call("POST", "/forms/submit", { body: { form: "contact", name: "Ann", email: "ann@visitor.example", message: "Hi" } })], ["someone signs in", await visitor.call("POST", "/auth/sign-in", { body: { email: editor.email, password: "lab-password-1", scope: "cms" } })], ["editor opens the list", await editor.call("GET", items)], ["visitor reads content", await visitor.call("GET", "/content/collections/custom-stories/records")]];
      for (const [name, result] of down) { note(`${name} while the database is down`, result); sim.check(`${name}: told plainly, not signed out`, result.status === 503 && result.error?.message, [name, result.status, result.error]); }
      fault("database-outage");
      await wait(300);
      const back = await editor.call("GET", `${items}/${row.id}`);
      sim.check("Everything works again without signing in", back.status === 200 && back.data.values.title === "Hosting is down", back);
    } finally { for (const name of ["email-outage", "build-behaviour", "database-outage"]) fault(name); sim.outage = false; }
    return seen;
  }
};
const names = { large: "The Harbour Post", crowd: "The Harbour Post", agency: "Rivermouth Trust", "one-address": "Molar House", outages: "The Harbour Post", closing: "Ember Table" };
await Promise.all(process.argv.slice(2).map(async (name) => {
  const sim = await site(name[0] + name.at(-1), names[name]);
  let measured;
  await sim.run(name, async () => { measured = await work[name](sim); });
  const result = sim.result();
  appendFileSync(`${folder}/results.jsonl`, JSON.stringify({ at: new Date().toISOString(), what: name, label: process.env.LABEL, measured, checks: sim.checks.length, failed: result.failed, anomalies: result.anomalies }) + "\n");
  console.log(`## ${name}`, JSON.stringify(measured, null, 1), "\nFAILED", JSON.stringify(result.failed, null, 1).slice(0, 2500), "\nODD", JSON.stringify(result.anomalies).slice(0, 1200));
}));
