// Unusual but plausible input, one probe after another: `node odd.mjs [area...]`.
// It prints what the platform answered, so that a person can judge it.
import { appendFileSync, mkdirSync } from "node:fs";
import { blueprints } from "./blueprints.mjs";
import { Person, Simulation, uuid, wait } from "./client.mjs";
import * as steps from "./scenarios.mjs";
const folder = `${process.env.LAB_DIR}/runs/odd`; mkdirSync(folder, { recursive: true });
const calm = { network: "fibre", visitorNetwork: "fibre", agencyNetwork: "fibre", clicks: "once" };
const stamp = Date.now().toString(36).slice(-4);
const short = (result) => `${result.status} ${result.error ? `${result.error.code}: ${result.error.message}${result.error.details ? " " + JSON.stringify(result.error.details).slice(0, 200) : ""}` : JSON.stringify(result.data).slice(0, 220)}`;
const list = (id) => `/cms/collections/${id}/records`;
const areas = {
  async import({ editor }, say) {
    const put = (rows, extra) => editor.call("POST", "/cms/collections/custom-stories/import", { body: { rows, ...extra } });
    const count = async () => (await editor.must("GET", list("custom-stories"))).total;
    for (const [name, rows] of Object.entries({
      "1,001 rows": Array.from({ length: 1001 }, (_, i) => ({ title: `R${i}` })), "no rows": [], "empty rows": [{}, {}],
      "date as 31/12/2026": [{ title: "Date", published: "31/12/2026" }], "unknown choice": [{ title: "Desk", desk: "Weather" }], "choice typed with its label": [{ title: "Desk2", desk: "Sport" }],
      "the same address twice": [{ title: "Same", slug: "same" }, { title: "Same", slug: "same" }], "the same title twice, no address": [{ title: "Twin" }, { title: "Twin" }],
      "one bad row of three": [{ title: "Good 1" }, { title: "Bad", published: "yesterday" }, { title: "Good 2" }],
      "a formula": [{ title: "=HYPERLINK(\"http://x.example\")" }], "script in text": [{ title: "<script>alert(1)</script>", body: "<img src=x onerror=alert(1)>" }],
      "a column that doesn't exist": [{ title: "Extra", Headline: "x" }], "emoji and other scripts": [{ title: "🌿 مرحبا 日本", slug: "" }], "slug with spaces and capitals": [{ title: "Slug", slug: "My Page / 2026!" }],
      "invisible characters": [{ title: "Zero\u0000width" }], "very long text": [{ title: "Long", body: "word ".repeat(60000) }], "a number where text goes": [{ title: 2026 }], "rows that aren't rows": ["a", null]
    })) { const before = await count(); say(name, short(await put(rows)), `added ${await count() - before}`); }
  },
  async publishing(sim, say) {
    const { editor, admin } = sim, add = (values) => editor.must("POST", list("custom-stories"), { body: { values } });
    for (const [name, rows] of Object.entries({
      "nothing but a title": [{ title: "Only a title" }], "completely empty": [{}], "an address with spaces": [{ title: "Slug", slug: "My Page / 2026!" }],
      "two with the same title": [{ title: "Twin" }, { title: "Twin" }], "one good and one empty": [{ title: "Good", slug: "good" }, {}], "a title in Arabic": [{ title: "مرحبا" }], "only an emoji": [{ title: "🌿" }]
    })) {
      const made = []; for (const row of rows) made.push(await add(row));
      const status = await admin.call("POST", "/cms/collections/custom-stories/status", { body: { recordIds: made.map(({ id }) => id), publishStatus: "queued_to_publish" } });
      if (status.status !== 200) { say(name, "queue", short(status)); continue; }
      const { environments } = await admin.must("GET", "/cms/publishing");
      const result = await admin.call("POST", "/cms/publish", { body: { target: "production", scope: "selected", version: environments.production.version, reviewed: status.data.map((row) => ({ collectionId: "custom-stories", id: row.id, modifiedAt: row.modifiedAt })) } });
      say(name, "publish", short(result), JSON.stringify((await steps.visitorOf(sim).must("GET", "/content/collections/custom-stories/records")).records.map(({ values }) => [values.title, values.slug])));
    }
  },
  async redirects({ editor, admin }, say) {
    const add = (values) => admin.call("POST", list("redirect-rules"), { body: { values: { statusCode: "301", ...values } } });
    for (const [sourcePath, targetUrl] of [["/old", "/new"], ["/old", "/other"], ["/loop", "/loop"], ["/a", "/b"], ["/b", "/a"], ["/c1", "/c2"], ["/c2", "/c3"], ["/", "/home"], ["no-slash", "/x"], ["https://other.example/page", "/x"], ["/js", "javascript:alert(1)"], ["/out", "https://other.example"], ["/Case Path", "/x"], ["/q?id=1", "/x"], ["/empty", ""], ["/proto", "//evil.example"], ["/*", "/x"]]) say(`${sourcePath} to ${targetUrl}`, short(await add({ sourcePath, targetUrl })));
    say("what websites get", JSON.stringify((await admin.must("GET", "/content/redirects")).redirects).slice(0, 900));
    say("editor adds one", short(await editor.call("POST", list("redirect-rules"), { body: { values: { sourcePath: "/ed", targetUrl: "/x", statusCode: "301" } } })));
  },
  /** The agency reshapes the content of a website that is already live, and the client carries on writing. */
  async structure(sim, say) {
    const { admin, editor, owner } = sim, path = `${sim.siteBase}/schema`, visitor = steps.visitorOf(sim, 3, "fibre");
    await steps.writeContent(sim); await steps.goLive(sim);
    const live = async () => { await wait(300); const { total, records } = await visitor.must("GET", "/content/collections/custom-stories/records?limit=5"); return `${total} live, first ${JSON.stringify(records[0]?.values).slice(0, 110)}`; };
    say("before", await live());
    const change = async (what, edit) => {
      const { collections, version } = await owner.must("GET", path);
      const next = structuredClone(collections); edit(next.find(({ id }) => id === "custom-stories"), next);
      const saved = await owner.call("PATCH", path, { body: { expectedVersion: version, collections: next } });
      const [first] = (await editor.must("GET", `${list("custom-stories")}?limit=1`)).records;
      const write = await editor.call("PUT", `${list("custom-stories")}/${first.id}`, { body: { expectedModifiedAt: first.modifiedAt, record: { ...first, values: { ...first.values, title: `${first.values.title}.` } } } });
      const { records } = await editor.must("GET", `${list("custom-stories")}?limit=100`);
      const queued = records.filter(({ publishStatus }) => publishStatus === "queued").map(({ id }) => id);
      say(what, `saved: ${short(saved)}`.slice(0, 260), `client saves: ${short(write).slice(0, 200)}`, `queued ${queued.length}`, await live());
      return saved.status;
    };
    const field = (key, label, type, more) => ({ key, label, type, ...more });
    await change("a new required field", (stories) => stories.fields.push(field("byline", "Byline", "text", { required: true })));
    await change("a new optional field", (stories) => stories.fields.push(field("place", "Place", "text")));
    await change("a field renamed for people", (stories) => { stories.fields[0].label = "Story"; });
    await change("a field's key changed", (stories) => { stories.fields[0].key = "story"; });
    await change("text turned into a number", (stories) => { stories.fields[0].type = "number"; });
    await change("a choice in use taken away", (stories) => { const desk = stories.fields.find(({ key }) => key === "desk"); desk.options = desk.options.slice(1); });
    await change("a choice renamed for people", (stories) => { stories.fields.find(({ key }) => key === "desk").options[0].label = "Headlines"; });
    await change("the fields in another order", (stories) => stories.fields.reverse());
    await change("the collection renamed for people", (stories) => { stories.label = "Articles"; });
    await change("the collection taken away", (_, all) => { all.splice(all.findIndex(({ id }) => id === "custom-stories"), 1); });
    await change("two collections with one name", (stories, all) => all.push({ ...structuredClone(stories), id: "custom-again" }));
    await change("a second collection with the same id", (stories, all) => all.push(structuredClone(stories)));
    say("a client tries it", short(await admin.call("PATCH", path, { body: { expectedVersion: (await owner.must("GET", path)).version, collections: [] } })));
    say("publishing afterwards", short(await editor.call("GET", "/cms/publishing")).slice(0, 300));
  },
  async languages(sim, say) {
    const { editor, admin } = sim;
    const settings = (await admin.must("GET", list("site-settings"))).records;
    say("settings rows", settings.map(({ values }) => JSON.stringify(values)).join().slice(0, 500));
    const save = async (row, changes, collection) => { const now = await admin.must("GET", `${list(collection)}/${row.id}`); return admin.call("PUT", `${list(collection)}/${row.id}`, { body: { expectedModifiedAt: now.modifiedAt, record: { ...now, values: { ...now.values, ...changes }, publishStatus: "draft" } } }); };
    const [site] = settings;
    if (site) for (const languages of ["fr", "fr, fr", "french", "en_ZA", "fr, de, es, it, pt, nl, ja, ar, he, zh-Hant, pl", "xx", "fr,ar"]) say(`languages "${languages}"`, short(await save(site, { languages }, "site-settings")));
    const row = await editor.must("POST", list("custom-stories"), { body: { values: { title: "Bread", body: "White bread", slug: "bread" } } });
    for (const translations of ['{"fr":{"title":"Pain"}}', '{"fr":{"title":""}}', '{"fr":{"slug":"pain"}}', '{"fr":{"nope":"x"}}', '{"klingon!":{"title":"x"}}', "not json", '{"ar":{"title":"خبز","body":"خبز أبيض"},"fr":{"title":"Pain"}}']) say(`translations ${translations}`, short(await save(row, { translations }, "custom-stories")));
    const now = await editor.must("GET", `${list("custom-stories")}/${row.id}`);
    sim.expected = new Map([[row.id, { collection: "custom-stories", values: now.values }]]);
    const live = await steps.publish(sim, admin, [row.id, ...(site ? [] : [])]);
    say("published", JSON.stringify({ live: live.live }), JSON.stringify((await steps.visitorOf(sim).must("GET", "/content/collections/custom-stories/records")).records.map(({ values }) => values)).slice(0, 400));
  },
  async uploads({ editor }, say) {
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const put = (fileName, dataBase64, contentType, size) => editor.call("POST", "/cms/collections/media-library/assets/file", { body: { fileName, contentType, data: dataBase64, size: size ?? Buffer.from(dataBase64, "base64").length } });
    const b = (text) => Buffer.from(text).toString("base64");
    for (const [name, data, type, size] of [["photo.png", png, "image/png"], ["photo.jpg", b("MZ this is a program"), "image/jpeg"], ["empty.png", "", "image/png"], ["logo.svg", b('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), "image/svg+xml"], ["../../etc/passwd.png", png, "image/png"], ["menu final (2) ÉTÉ 🌿.png", png, "image/png"], ["page.html", b("<script>1</script>"), "text/html"], ["a.png", "not base64!!", "image/png", 5], ["x".repeat(400) + ".png", png, "image/png"], ["IMG_1234.HEIC", b("ftypheic"), "image/heic"]]) say(name.slice(0, 40), short(await put(name, data, type, size)));
  },
  async forms(sim, say) {
    const visitor = (n) => steps.visitorOf(sim, 100 + n), { admin } = sim;
    const inbox = async () => (await admin.must("GET", list("form-submissions"))).total;
    let n = 0;
    for (const [name, body] of Object.entries({
      "hidden field filled in by a browser or password manager": { form: "contact", name: "Ann", email: "ann@visitor.example", message: "Hi", website: "https://ann.example" },
      "line breaks in the name": { form: "contact", name: "Ann\r\nBcc: all@visitor.example", email: "ann1@visitor.example", message: "Hi" },
      "spaces around the email": { form: "contact", name: "Ann", email: "  Ann2@Visitor.Example ", message: "Hi" }, "email without a dot": { form: "contact", name: "Ann", email: "ann@visitor", message: "Hi" }, "accents in the email": { form: "contact", name: "Zoë", email: "zoë@visitor.example", message: "Hi" },
      "only an emoji": { form: "contact", name: "👍", email: "e@visitor.example", message: "👍" }, "a novel": { form: "contact", name: "Ann", email: "n@visitor.example", message: "x".repeat(30000) }, "markup": { form: "contact", name: "<b>Ann</b>", email: "m@visitor.example", message: "<script>alert(1)</script>" },
      "no body": undefined, "a list": [], "a form that doesn't exist": { form: "custom-gone", email: "g@visitor.example", fields: { a: "b" } }
    })) { const before = await inbox(); const result = await visitor(++n).call("POST", "/forms/submit", { headers: { "idempotency-key": uuid() }, body }); say(name, short(result), `stored ${await inbox() - before}`); }
  },
  async bookings(sim, say) {
    const visitor = steps.visitorOf(sim, 90);
    await visitor.call("GET", "/forms/availability?form=custom-booking");
    const definition = (await visitor.must("GET", "/forms/definitions?form=custom-booking")); const soon = (days, time) => `${new Date(Date.now() + days * 864e5).toISOString().slice(0, 10)}T${time}`;
    let n = 0;
    const book = async (name, booking, extra = {}) => say(name, short(await steps.visitorOf(sim, 90 + ++n).call("POST", "/forms/submit", { headers: { "idempotency-key": uuid() }, body: { form: "custom-booking", revision: definition.revision, name: "Bo", email: `bo${n}@visitor.example`, fields: { notes: "" }, booking, ...extra } })));
    await book("an ordinary table", { start: soon(9, "19:00"), people: 2 });
    await book("the hidden field filled in", { start: soon(9, "19:00"), people: 2 }, { website: "x" });
    await book("30 February", { start: "2027-02-30T19:00", people: 2 }); await book("yesterday", { start: soon(-1, "19:00"), people: 2 }); await book("in ten years", { start: "2036-05-05T19:00", people: 2 });
    await book("nobody", { start: soon(9, "19:00"), people: 0 }); await book("minus two people", { start: soon(9, "19:00"), people: -2 }); await book("two and a half people", { start: soon(9, "19:00"), people: 2.5 }); await book("people as text", { start: soon(9, "19:00"), people: "2" }); await book("400 people", { start: soon(9, "19:00"), people: 400 });
    await book("at 19:07", { start: soon(9, "19:07"), people: 2 }); await book("at 04:00, closed", { start: soon(9, "04:00"), people: 2 }); await book("ends before it starts", { start: soon(9, "19:00"), end: soon(9, "18:00"), people: 2 }); await book("a time zone added", { start: `${soon(9, "19:00")}Z`, people: 2 }); await book("no time", {}); await book("an item that doesn't exist", { start: soon(9, "19:00"), people: 2, item: "zz" });
  },
  async accounts(sim, say) {
    let n = 0;
    const join = async (name, body) => say(name, short(await steps.visitorOf(sim, 60 + ++n).call("POST", "/auth/sign-up", { body: { name: "Cy", email: `cy${n}@visitor.example`, password: "a long enough password", ...body } })));
    await join("ordinary", { email: "cy@visitor.example" }); await join("same email in capitals", { email: "CY@Visitor.example" }); await join("same email with spaces", { email: " cy@visitor.example " });
    await join("password of spaces", { password: "          " }); await join("password of 2,000 characters", { password: "x".repeat(2000) }); await join("emoji password", { password: "🌿🌿🌿🌿🌿🌿🌿🌿" }); await join("password equals email", { email: "samesame@visitor.example", password: "samesame@visitor.example" }); await join("password 12345678", { password: "12345678" }); await join("no name", { name: "" }); await join("name of 5,000 characters", { name: "N".repeat(5000) });
    const signIn = async (name, email, password) => say(name, short(await steps.visitorOf(sim, 80 + ++n).call("POST", "/auth/sign-in", { body: { email, password, scope: "shop" } })).replace(/"token":"[^"]+"/, '"token":"…"'));
    await signIn("signing in with capitals", "CY@VISITOR.EXAMPLE", "a long enough password"); await signIn("a space after the password", "cy@visitor.example", "a long enough password "); await signIn("a space after the email", "cy@visitor.example ", "a long enough password");
  }
};
const on = { structure: "The Harbour Post", import: "The Harbour Post", publishing: "The Harbour Post", redirects: "The Harbour Post", languages: "The Harbour Post", uploads: "The Harbour Post", forms: "The Harbour Post", bookings: "Ember Table", accounts: "Cellar Nine" };
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(areas);
await Promise.all(wanted.map(async (area, index) => {
  const sim = new Simulation({ id: `o${index}${stamp}`, blueprint: blueprints.find(({ name }) => name === on[area]), mood: calm, logFile: `${folder}/steps.jsonl` });
  sim.number = 900 + index;
  const owner = new Person(sim, { name: "agency", address: `10.255.1.${index}` }); await owner.signIn("owner@agency.example");
  await steps.setUp(sim, owner);
  const lines = [], say = (...parts) => { lines.push(parts.join("  |  ")); appendFileSync(`${folder}/answers.jsonl`, JSON.stringify({ area, answer: parts }) + "\n"); };
  await sim.run(area, () => areas[area](sim, say));
  console.log(`\n## ${area}\n${lines.join("\n")}\n${JSON.stringify(sim.result().failed).slice(0, 700)} ${JSON.stringify(sim.result().anomalies).slice(0, 700)}`);
}));
