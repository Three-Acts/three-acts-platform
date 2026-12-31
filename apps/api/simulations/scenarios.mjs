// What happens to one website from its first day: Three Acts sets it up, the
// client's people edit it, visitors use it, and everyone makes mistakes.
import * as forms from "../../../packages/sdk/dist/forms/index.js";
import { Lost, PASSWORD, Person, uuid, wait } from "./client.mjs";

const records = (id) => `/cms/collections/${id}/records`;
const record = (id, key) => `${records(id)}/${key}`;
const slugify = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const pricing = (currency) => ({ currency, vatRate: 0.15, pricesIncludeVat: true, shipping: { domesticCountry: "ZA", defaultCountry: null, delivery: true, domestic: 5, international: 25, freeOverInclVat: null, collection: 0 } });

/** Something a person might type into a field of this type. */
function plausible(field, random) {
  switch (field.type) {
    case "number": return random.between(1, 4000);
    case "boolean": return random.chance(0.5);
    case "select": return random.pick(field.options).value;
    case "datetime": return new Date(Date.UTC(2027, random.between(0, 11), random.between(1, 28), 10)).toISOString();
    case "textarea": return random.pick(["Short note.", "Two lines\nof text.", "“Curly quotes”, a dash – and café, naïve, 日本語 and 🌿.", "Pasted <b>from</b> an email & more", "word ".repeat(400).trim()]);
    case "text": return random.pick(["Plain", "O'Brien & Sons", "50% off; \"today\"", "Ünïcode ✓", "  spaces around  "]);
    default: return "";
  }
}

export async function setUp(sim, owner) {
  const { blueprint, random } = sim;
  const key = `w${sim.id}`.replace(/[^a-z0-9]/g, "");
  const slug = "web";
  const base = `/cms/agency/workspaces/${key}`;
  Object.assign(sim, { key, slug, base, siteBase: `${base}/sites/${slug}` });
  const agency = owner.with({ simulation: sim, name: "agency", network: sim.mood.agencyNetwork, random: random });
  sim.owner = agency;
  /** A retry after a lost answer can find that the first one arrived. */
  const create = async (path, body, taken) => {
    const before = sim.counts.retriesAfterLostConnection ?? 0;
    const result = await agency.call("POST", path, { body });
    const retried = (sim.counts.retriesAfterLostConnection ?? 0) > before;
    if (result.status < 300) return result;
    if (retried && result.status === 409 && result.error.code === taken) { sim.count("firstTryHadWorked"); return result; }
    throw new Error(`${path} ${result.status} ${JSON.stringify(result.error)}`);
  };
  await sim.run("Create the client and the website", async () => {
    await create("/cms/agency/workspaces", { name: blueprint.name, slug: key }, "address_taken");
    const body = { name: "Website", slug, siteUrl: `https://${key}--${slug}.sites.example.org` };
    if (sim.mood.clicks === "double") {
      const both = await Promise.all([1, 2].map(() => agency.call("POST", `${base}/sites`, { body })));
      sim.check("A double click makes one website", both.filter(({ status }) => status < 300).length <= 1 || random === null, both.map(({ status, error }) => [status, error]));
    } else await create(`${base}/sites`, body, "address_taken");
    const view = await agency.must("GET", base);
    sim.check("The website is listed once", view.sites.filter((entry) => entry.slug === slug).length === 1, view.sites);
  });

  const { products, booking, levels, forms: list = [] } = blueprint;
  sim.features = [...(products ? ["auth", "commerce", "order-history"] : levels ? ["auth"] : []), "forms"];
  await sim.run("Turn on the features", async () => {
    const wrong = await agency.call("PATCH", `${sim.siteBase}/features`, { body: { features: ["order-history"] } });
    sim.check("Order history without accounts is refused", wrong.status >= 400 && wrong.status < 500, wrong);
    const { features } = await agency.must("PATCH", `${sim.siteBase}/features`, { body: { features: sim.features } });
    sim.check("Exactly the chosen features are on", [...features].sort().join() === [...sim.features].sort().join(), features);
  });

  await sim.run("Shape the content", async () => {
    const saved = await agency.call("PATCH", `${sim.siteBase}/schema`, { body: { expectedVersion: 0, collections: blueprint.collections } });
    if (saved.status !== 200 && saved.status !== 409) throw new Error(JSON.stringify(saved.error));
    const again = await agency.call("PATCH", `${sim.siteBase}/schema`, { body: { expectedVersion: 0, collections: [] } });
    sim.check("An old copy of the structure can't overwrite the new one", again.status === 409, again);
  });

  await sim.run("Set up forms and bookings", async () => {
    const definitions = list.map((form) => ({ ...form }));
    if (booking) definitions.push({ id: "custom-booking", label: "Booking", fields: [{ key: "notes", label: "Notes", type: "textarea" }], availability: booking });
    const current = await agency.must("GET", `${sim.siteBase}/forms`);
    const saved = await agency.call("PATCH", `${sim.siteBase}/forms`, { body: { expectedVersion: current.version, definitions, timeZone: random.pick(["Africa/Johannesburg", "Europe/London", "America/New_York", "Asia/Tokyo"]) } });
    if (saved.status !== 200 && saved.status !== 409) throw new Error(JSON.stringify(saved.error));
    const { definitions: stored } = await agency.must("GET", `${sim.siteBase}/forms`);
    sim.check("Every form is stored", stored.length === definitions.length, stored.map(({ id }) => id));
  });

  if (products) await sim.run("Set prices and delivery", async () => {
    sim.currency = random.pick(["ZAR", "USD", "EUR", "GBP"]);
    const { version } = await agency.must("GET", `${sim.siteBase}/config`);
    const saved = await agency.call("PATCH", `${sim.siteBase}/config`, { body: { expectedVersion: version, shop: pricing(sim.currency) } });
    if (saved.status !== 200 && saved.status !== 409) throw new Error(JSON.stringify(saved.error));
  });

  await sim.run("Invite the client's people", async () => {
    const join = async (role, who) => {
      const email = `${who}@${key}.example`;
      const sent = await agency.call("POST", `${base}/invitations`, { body: { email, role } });
      if (sent.status >= 300 && sent.status !== 409) throw new Error(JSON.stringify(sent.error));
      const { invitations } = await agency.must("GET", `${base}/members`);
      const id = invitations.find((entry) => entry.email === email).id;
      const { link } = await agency.must("GET", `/cms/agency/invitations/${id}/link`);
      const token = decodeURIComponent(link.split("#")[1].replace(/^.*?=/, ""));
      const person = new Person(sim, { name: who, network: sim.mood.network, address: `10.${sim.number >> 8}.${sim.number & 255}.${role === "admin" ? 2 : 3}`, workspace: key, site: slug });
      const short = await person.call("POST", "/auth/invitation", { body: { token, action: "accept", name: who, password: "abc" } });
      sim.check("A short password is refused with a reason", short.status === 422 && /8/.test(short.error.message), short.error);
      const accepted = await person.call("POST", "/auth/invitation", { body: { token, action: "accept", name: who, password: PASSWORD } });
      if (accepted.status < 300) person.token = accepted.data.token;
      else await person.signIn(email);
      person.email = email;
      return person;
    };
    sim.admin = await join("admin", "admin");
    sim.editor = await join("editor", "editor");
  });
  return sim;
}

/** Saves a new item the way Source does. After a lost answer the person looks at the list before trying again. */
async function createItem(sim, person, collection, values) {
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const result = await person.once("POST", records(collection), { body: { values } });
      if (result.status < 300) return result.data;
      if (attempt && result.status < 500) {
        const { records: rows } = await person.must("GET", `${records(collection)}?limit=100`);
        const row = rows.find((entry) => entry.values.slug === values.slug);
        if (row) { sim.count("firstTryHadWorked"); return row; }
      }
      throw new Error(`Creating ${collection} answered ${result.status} ${JSON.stringify(result.error)}`);
    } catch (error) { if (!(error instanceof Lost)) throw error; sim.count("retriesAfterLostConnection"); }
  }
  throw new Error("The network never recovered.");
}
/** Saves, and after a lost answer finds out whether the save arrived. */
async function saveItem(sim, person, collection, current, changes) {
  const body = { expectedModifiedAt: current.modifiedAt, record: { ...current, values: { ...current.values, ...changes }, publishStatus: "draft" },
    // As Source does, so units sold meanwhile stay sold.
    ...(collection === "products" && { stockFrom: current.values.inventory }) };
  const before = sim.counts.retriesAfterLostConnection ?? 0;
  const result = await person.call("PUT", record(collection, current.id), { body });
  if (result.status === 409 && (sim.counts.retriesAfterLostConnection ?? 0) > before) {
    const now = await person.must("GET", record(collection, current.id));
    if (Object.entries(changes).every(([key, value]) => now.values[key] === value)) { sim.count("ownSaveShownAsConflict"); return { status: 200, data: now }; }
  }
  return result;
}

export async function writeContent(sim) {
  const { admin, blueprint, editor, random } = sim;
  sim.expected = new Map();
  const [first] = blueprint.collections;
  await sim.run("Write the first pages", async () => {
    for (const collection of blueprint.collections) {
      const many = blueprint.many && collection === first ? 40 : random.between(2, 4);
      for (let i = 0; i < many; i++) {
        const title = `${collection.label} ${i + 1}`;
        const values = { title, slug: slugify(title), ...Object.fromEntries(collection.fields.map((field) => [field.key, plausible(field, random, i)])) };
        const saved = await createItem(sim, editor, collection.id, values);
        for (const field of collection.fields.filter(({ type }) => ["textarea", "number", "boolean", "select"].includes(type))) {
          sim.check(`A ${field.type} field keeps what was typed`, saved.values[field.key] === values[field.key], { typed: values[field.key], stored: saved.values[field.key] });
        }
        sim.expected.set(saved.id, { collection: collection.id, values: saved.values, modifiedAt: saved.modifiedAt });
      }
      const { total } = await editor.must("GET", records(collection.id));
      sim.check("No item was saved twice", total === many, { total, many });
    }
  });
  await sim.run("Make beginner's mistakes", async () => {
    const [id] = sim.expected.keys();
    const { values } = sim.expected.get(id);
    const attempts = [
      ["an address already in use", { title: "Copy", slug: values.slug }], ["an address with spaces and capitals", { title: "Big Sale", slug: "Big Sale!" }],
      ["a full web address as the address", { title: "Link", slug: "https://example.org/page" }], ["a very long title", { title: "x".repeat(5000), slug: "long" }],
      ["an unknown field", { title: "Odd", slug: "odd", nonsense: "1" }], ["a control character", { title: "a\u0000b", slug: "nul" }], ["half an emoji", { title: "a\ud83d", slug: "half" }]
    ];
    for (const [what, body] of attempts) {
      const result = await editor.call("POST", records(first.id), { body: { values: body } });
      sim.check(`Typing ${what} never breaks anything`, result.status < 500, result.error);
      if (result.status < 300) await editor.call("DELETE", record(first.id, result.data.id));
    }
    for (const field of first.fields) {
      const wrong = { number: "twelve", select: "not-listed", datetime: "next Tuesday", boolean: "maybe" }[field.type];
      if (!wrong) continue;
      const result = await editor.call("POST", records(first.id), { body: { values: { title: "Wrong", slug: "wrong", [field.key]: wrong } } });
      sim.check(`A wrong ${field.type} is refused by name`, result.status === 400 && result.error.message.includes(field.label), result.error ?? result.data?.values);
      if (result.status < 300) await editor.call("DELETE", record(first.id, result.data.id));
    }
    for (const [who, path, body] of [["text", records(first.id), "hello"], ["list", records(first.id), []], ["missing collection", records("custom-nothing"), { values: {} }]]) {
      const result = await editor.call("POST", path, { body });
      sim.check(`A broken request (${who}) gets an explanation`, result.status >= 400 && result.status < 500, result);
    }
  });
  await sim.run("Two people edit the same item", async () => {
    const [id, item] = random.pick([...sim.expected]);
    const [mine, theirs] = await Promise.all([admin, editor].map((who) => who.must("GET", record(item.collection, id))));
    const results = await Promise.all([saveItem(sim, admin, item.collection, mine, { title: "Admin's title" }), saveItem(sim, editor, item.collection, theirs, { title: "Editor's title" })]);
    const won = results.filter(({ status }) => status === 200), lost = results.filter(({ status }) => status !== 200);
    sim.check("One save wins and the other is told", won.length === 1 && lost[0]?.status === 409 && lost[0].error.code === "conflict", results.map(({ status, error }) => [status, error]));
    const now = await admin.must("GET", record(item.collection, id));
    sim.check("The winner's words are the stored ones", now.values.title === won[0]?.data.values.title, now.values.title);
    // The loser reads the message, opens the latest version and saves again.
    const again = await saveItem(sim, editor, item.collection, now, { title: item.values.title });
    sim.check("Saving on top of the latest version works", again.status === 200, again.error);
    Object.assign(item, { modifiedAt: again.data?.modifiedAt });
  });
  await sim.run("Several people edit different items at once", async () => {
    const items = [...sim.expected].slice(0, 6);
    const results = await Promise.all(items.map(([id, item], i) => (i % 2 ? admin : editor).must("GET", record(item.collection, id)).then((current) => saveItem(sim, i % 2 ? admin : editor, item.collection, current, { title: `${item.values.title} (edited ${i})` }))));
    sim.check("Nobody is refused for working next to someone", results.every(({ status }) => status === 200), results.map(({ status, error }) => [status, error]));
    for (const [i, [id, item]] of items.entries()) {
      const now = await admin.must("GET", record(item.collection, id));
      sim.check("No edit is lost", now.values.title === `${item.values.title} (edited ${i})`, now.values.title);
      Object.assign(item, { values: now.values, modifiedAt: now.modifiedAt });
    }
  });
  await sim.run("Click Save again and again", async () => {
    const [id, item] = random.pick([...sim.expected]);
    const current = await editor.must("GET", record(item.collection, id));
    const body = { expectedModifiedAt: current.modifiedAt, record: { ...current, values: { ...current.values, title: "Impatient" }, publishStatus: "draft" } };
    const results = await Promise.all([1, 2, 3, 4].map(() => editor.call("PUT", record(item.collection, id), { body })));
    const now = await editor.must("GET", record(item.collection, id));
    sim.check("The change is saved", now.values.title === "Impatient", results.map(({ status }) => status));
    sim.count("doubleSaveShownAsConflict", results.filter(({ status }) => status === 409).length);
    const { versions } = await editor.must("GET", `${record(item.collection, id)}/history`);
    sim.check("There is a history to go back to", versions.length >= 1, versions.length);
    Object.assign(item, { values: now.values, modifiedAt: now.modifiedAt });
    const old = versions.at(-1);
    const back = await editor.call("POST", `${record(item.collection, id)}/history`, { body: { versionId: old.id ?? old.versionId, expectedModifiedAt: now.modifiedAt } });
    sim.check("An earlier version can be restored", back.status === 200 || (back.status === 409 && (sim.counts.retriesAfterLostConnection ?? 0) > 0), back.error);
    const latest = await editor.must("GET", record(item.collection, id));
    Object.assign(item, { values: latest.values, modifiedAt: latest.modifiedAt });
  });
}

/** Queue, review, publish, build, check what visitors get. */
export async function publish(sim, person, ids, { target = "production" } = {}) {
  const reviewed = [];
  for (const collection of new Set(ids.map((id) => sim.expected.get(id).collection))) {
    const recordIds = ids.filter((id) => sim.expected.get(id).collection === collection);
    const rows = await person.must("POST", `/cms/collections/${collection}/status`, { body: { recordIds, publishStatus: "queued_to_publish" } });
    for (const row of rows) reviewed.push({ collectionId: collection, id: row.id, modifiedAt: row.modifiedAt });
  }
  const { environments } = await person.must("GET", "/cms/publishing");
  const { version } = environments[target];
  const before = sim.counts.retriesAfterLostConnection ?? 0;
  const result = await person.call("POST", "/cms/publish", { body: { target, version, reviewed, scope: "selected" } });
  if (result.status === 409 && (sim.counts.retriesAfterLostConnection ?? 0) > before) sim.count("ownPublishShownAsConflict");
  else if (result.status !== 200) throw new Error(`Publish answered ${result.status} ${JSON.stringify(result.error)}`);
  const asked = await person.call("POST", "/deploy", { body: { target, version, ...(result.data?.revision && { revision: result.data.revision }) } });
  // Someone else published in between. Their build carries this change too.
  if (asked.status === 409 && asked.error.code === "publication_changed") { sim.count("buildLeftToTheNextPublisher"); return { result, live: true, overtaken: true }; }
  if (asked.status >= 300) throw new Error(`Deploy answered ${asked.status} ${JSON.stringify(asked.error)}`);
  const deploy = asked.data;
  for (let i = 0; i < 40; i++) {
    const status = await person.must("GET", `/deploy-status?target=${target}&id=${deploy.deploymentId}${deploy.revision ? `&revision=${deploy.revision}` : ""}`);
    const state = status.state ?? status.status ?? status.readyState;
    if (/ready/i.test(state)) return { result, deploy, status, live: true };
    if (/error|fail|cancel/i.test(state)) return { result, deploy, status, live: false };
    await wait(400);
  }
  // A later publish replaced this one before it was confirmed. Its content is live, but this person is never told.
  const now = await person.must("GET", "/cms/publishing");
  sim.count("publishNeverConfirmed");
  if (now) return { result, deploy, live: false, unconfirmed: true };
}
export const visitorOf = (sim, n = 0, network = sim.mood.visitorNetwork) => new Person(sim, { name: `visitor ${n}`, network, address: `100.${64 + (sim.number >> 8)}.${sim.number & 255}.${1 + (n % 250)}`, workspace: sim.key, site: sim.slug });

export async function goLive(sim) {
  const { editor, admin, random, blueprint } = sim;
  const visitor = visitorOf(sim);
  const live = async (collection) => (await visitor.must("GET", `/content/collections/${collection}/records?limit=500`)).records;
  await sim.run("Publish for the first time", async () => {
    for (const collection of blueprint.collections) sim.check("Drafts stay private", !(await live(collection.id)).length, collection.id);
    const ids = [...sim.expected.keys()];
    sim.held = ids.length > 3 ? ids.pop() : undefined;
    sim.live = ids;
    const outcome = await publish(sim, admin, ids);
    sim.check("The website goes live", outcome.live, outcome.status);
    for (const collection of blueprint.collections) {
      const rows = await live(collection.id);
      const wanted = ids.filter((id) => sim.expected.get(id).collection === collection.id);
      sim.check("Visitors get every published item and nothing else", rows.length === wanted.length, { got: rows.length, wanted: wanted.length });
      for (const row of rows) sim.check("Visitors read the words that were saved", row.values.title === sim.expected.get(row.id)?.values.title, [row.values.title, sim.expected.get(row.id)?.values.title]);
    }
  });
  await sim.run("Change a live page without publishing", async () => {
    const id = random.pick(sim.live), item = sim.expected.get(id);
    const saved = await saveItem(sim, editor, item.collection, await editor.must("GET", record(item.collection, id)), { title: "Not yet public" });
    sim.check("The edit is saved", saved.status === 200, saved.error);
    const row = (await live(item.collection)).find((entry) => entry.id === id);
    sim.check("Visitors keep the old words until someone publishes", row?.values.title === item.values.title, row?.values.title);
    const [slug] = [`${item.values.slug}-new`];
    const renamed = await saveItem(sim, editor, item.collection, saved.data, { slug });
    sim.check("A live page can get another address", renamed.status === 200, renamed.error);
    Object.assign(item, { values: renamed.data?.values ?? item.values });
    const outcome = await publish(sim, admin, [id]);
    sim.check("The change goes live", outcome.live && (await live(item.collection)).some((entry) => entry.values.slug === slug), outcome.status);
  });
  await sim.run("Publish after someone changed it meanwhile", async () => {
    const id = random.pick(sim.live), item = sim.expected.get(id);
    const [row] = await admin.must("POST", `/cms/collections/${item.collection}/status`, { body: { recordIds: [id], publishStatus: "queued_to_publish" } });
    const changed = await saveItem(sim, editor, item.collection, await editor.must("GET", record(item.collection, id)), { title: "Changed after review" });
    const { environments } = await admin.must("GET", "/cms/publishing");
    const result = await admin.call("POST", "/cms/publish", { body: { target: "production", version: environments.production.version, scope: "selected", reviewed: [{ collectionId: item.collection, id, modifiedAt: row.modifiedAt }] } });
    sim.check("Words nobody reviewed don't go live", result.status === 409, result);
    Object.assign(item, { values: changed.data.values });
    await publish(sim, admin, [id]);
  });
  await sim.run("Two people press Publish together", async () => {
    const ids = sim.live.slice(0, 2);
    if (ids.length < 2) return;
    for (const [i, id] of ids.entries()) {
      const item = sim.expected.get(id);
      const saved = await saveItem(sim, editor, item.collection, await editor.must("GET", record(item.collection, id)), { title: `Together ${i}` });
      if (saved.status !== 200) throw new Error(JSON.stringify(saved.error));
      Object.assign(item, { values: saved.data.values });
    }
    await Promise.all([publish(sim, admin, [ids[0]]), publish(sim, editor, [ids[1]])]);
    for (const [i, id] of ids.entries()) {
      const row = (await live(sim.expected.get(id).collection)).find((entry) => entry.id === id);
      sim.check("Both changes are live", row?.values.title === `Together ${i}`, row?.values.title);
    }
  });
  await sim.run("Take a page down and delete one", async () => {
    const id = sim.live.at(-1), item = sim.expected.get(id);
    const removed = await editor.call("DELETE", record(item.collection, id), {});
    sim.count(`deleteLive${removed.status}`);
    const gone = !(await live(item.collection)).some((entry) => entry.id === id);
    if (removed.status === 200) sim.check("A deleted page is gone for visitors", gone, removed);
    const again = await editor.call("DELETE", record(item.collection, id), {});
    sim.check("Deleting twice is harmless", again.status < 500, again);
    // When the first answer got lost, the second says the page is already gone.
    if (gone) { sim.live.pop(); sim.expected.delete(id); }
  });
  await sim.run("Go back to an earlier version of the website", async () => {
    const { versions } = await admin.must("GET", "/cms/history?limit=25");
    const good = versions.filter(({ event }) => event !== "staging");
    if (good.length < 2) return sim.check("The website has versions", false, versions);
    const before = await live(blueprint.collections[0].id);
    const denied = await editor.call("POST", "/cms/history", { body: { revision: good[1].revision, confirm: true, expectedRevision: good[0].revision } });
    sim.check("Only administrators restore a website", denied.status === 403, denied);
    const retried = () => sim.counts.retriesAfterLostConnection;
    const release = async ({ changing, leaving }) => {
      const reviewed = await Promise.all([...changing, ...leaving].map(async ({ collectionId, id }) => ({ collectionId, id, modifiedAt: (await admin.must("GET", record(collectionId, id))).modifiedAt })));
      if (!reviewed.length) return;
      const { environments } = await admin.must("GET", "/cms/publishing");
      const result = await admin.call("POST", "/cms/publish", { body: { target: "production", version: environments.production.version, scope: "selected", reviewed } });
      sim.check("What a restore queued can be published", result.status === 200 || (result.status === 409 && retried()), result.error);
    };
    const titles = (rows) => rows.map(({ id, values }) => id + values.title).sort().join();
    const restored = await admin.call("POST", "/cms/history", { body: { revision: good[1].revision, confirm: true, expectedRevision: good[0].revision } });
    sim.check("The website can be restored", restored.status === 200, restored.error);
    sim.check("A restore waits for the next publish", titles(await live(blueprint.collections[0].id)) === titles(before), restored.data);
    await release(restored.data);
    const [newest] = (await admin.must("GET", "/cms/history?limit=1")).versions;
    const request = { revision: good[0].revision, expectedRevision: newest.revision };
    // What the first restore took off only comes back when it is asked for.
    const { missing } = await admin.must("POST", "/cms/history", { body: { ...request, preview: true } });
    const bringBack = missing.filter(({ was }) => was === "unpublished").map(({ collectionId, id }) => ({ collectionId, id }));
    const back = await admin.call("POST", "/cms/history", { body: { ...request, confirm: true, bringBack } });
    sim.check("And forward again", back.status === 200, back.error);
    await release(back.data);
    // Deleting a live page isn't a version of its own, so the newest version still has it.
    const after = (await live(blueprint.collections[0].id)).filter(({ id }) => before.some((row) => row.id === id));
    sim.check("The website is what it was", titles(after) === titles(before), { before: before.length, after: after.length });
  });
}

export async function boundaries(sim, neighbour) {
  await sim.run("Try doors that should be closed", async () => {
    const { admin, blueprint, editor } = sim;
    const stranger = visitorOf(sim, 9, "fibre");
    const collection = blueprint.collections[0].id;
    for (const path of [records(collection), "/cms/people", "/cms/publishing", records("form-submissions"), `${sim.siteBase}/forms`, "/cms/history"]) {
      const result = await stranger.call("GET", path);
      sim.check("A stranger can't read what's behind the sign-in", result.status === 401, [path, result.status]);
    }
    for (const [method, path, body] of [["PATCH", `${sim.siteBase}/features`, { features: [] }], ["DELETE", sim.siteBase], ["PATCH", `${sim.siteBase}/schema`, { expectedVersion: 1, collections: [] }], ["POST", `${sim.base}/invitations`, { email: "x@example.org", role: "admin" }], ["PATCH", `${sim.siteBase}/forms`, { expectedVersion: 1, definitions: [] }]]) {
      const result = await editor.call(method, path, { body });
      sim.check("An editor can't change how the website works", result.status === 403, [method, path, result.status]);
    }
    const tampered = await editor.with({ token: editor.token.slice(0, -4) + "AAAA" }).call("GET", records(collection));
    sim.check("A changed session is refused", tampered.status === 401, tampered.status);
    if (neighbour?.live?.length) {
      const [id] = neighbour.live, item = neighbour.expected.get(id);
      for (const person of [admin, editor]) {
        const cross = person.with({ workspace: neighbour.key });
        const results = [await cross.call("GET", record(item.collection, id)), await cross.call("DELETE", record(item.collection, id), {}), await cross.call("GET", `${neighbour.siteBase}/forms`), await cross.call("GET", records("form-submissions"))];
        sim.check("One client can't open another client's website", results.every(({ status }) => [401, 403, 404].includes(status)), results.map(({ status }) => status));
        const mixed = await person.call("GET", record(item.collection, id));
        sim.check("Another client's item isn't found here", [404, 400].includes(mixed.status), mixed.status);
      }
    }
  });
}

export async function enquiries(sim) {
  const { admin, blueprint, editor, random } = sim;
  sim.messages = new Set();
  await sim.run("Visitors send forms", async () => {
    const definitions = [...(blueprint.forms ?? [])];
    for (const [n, form] of [...definitions, ...definitions].entries()) {
      const visitor = visitorOf(sim, 20 + n);
      const { revision } = await visitor.must("GET", `/forms/definitions?form=${form.id}`).then((data) => data.definition ?? data.form ?? data);
      const key = uuid();
      const body = { form: form.id, revision, email: `v${n}@visitor.example`, name: random.pick(["Ann", "José", "李", "O'Neil", "Van der Berg-Smith"]), fields: Object.fromEntries(form.fields.map((field) => [field.key, field.type === "boolean" ? true : field.type === "select" ? field.options[0].value : field.type === "textarea" ? "Hello\n\n<script>alert(1)</script> 🌿" : "Some words"])) };
      const send = () => visitor.call("POST", "/forms/submit", { body, headers: { "idempotency-key": key } });
      const results = sim.mood.clicks === "double" ? await Promise.all([send(), send(), send()]) : [await send()];
      sim.check("The form is received", results.every(({ status }) => status === 201), results.map(({ status, error }) => [status, error]));
      sim.messages.add(key);
      const required = form.fields.find((field) => field.required);
      if (required) {
        const missing = await visitor.call("POST", "/forms/submit", { body: { ...body, fields: {} } });
        sim.check("A missing answer is named", missing.status === 400 && JSON.stringify(missing.error).includes(required.label), missing.error);
      }
      const bad = await visitor.call("POST", "/forms/submit", { body: { ...body, email: random.pick(["ann@", "ann at example.org", "", "a@b"]) } });
      sim.check("A mistyped email is refused", bad.status === 400, bad);
      const old = await visitor.call("POST", "/forms/submit", { body: { ...body, revision: "old-page" } });
      sim.check("A page left open since the form changed is told to reload", old.status >= 400 && old.status < 500, old);
    }
    const visitor = visitorOf(sim, 40);
    for (const form of ["contact", "newsletter"]) {
      const key = uuid();
      const sent = await visitor.call("POST", "/forms/submit", { headers: { "idempotency-key": key }, body: { form, name: "Ann", email: "ann@visitor.example", message: "Is this open on Sunday?", consent: true } });
      sim.check("A standard form is received", sent.status === 201, sent.error);
      if (sent.status === 201) sim.messages.add(key);
    }
    const hidden = uuid();
    const bot = await visitorOf(sim, 41, "fibre").call("POST", "/forms/submit", { headers: { "idempotency-key": hidden }, body: { form: "contact", name: "Bot", email: "bot@spam.example", message: "Buy", website: "http://spam" } });
    sim.check("A bot learns nothing", bot.status === 201 && bot.data.submissionId, bot);
    if (bot.status === 201) sim.messages.add(hidden);
  });
  await sim.run("The client reads the inbox", async () => {
    const inbox = await admin.must("GET", `${records("form-submissions")}?limit=100`);
    sim.check("Every message arrived once", inbox.total === sim.messages.size && inbox.records.every(({ id }) => sim.messages.has(id)), { inbox: inbox.total, sent: sim.messages.size });
    const suspect = inbox.records.filter(({ values }) => values.spam === "yes");
    sim.check("Only the message with the hidden field is possible spam", suspect.length === 1 && suspect[0].values.email === "bot@spam.example", suspect);
    const cleared = suspect[0] && await admin.call("POST", record("form-submissions", suspect[0].id), { body: { action: "not-spam" } });
    if (cleared) sim.check("Possible spam can join the other messages", cleared.data?.values.spam === "", cleared.error);
    const mark = inbox.records[0] && await admin.call("POST", record("form-submissions", inbox.records[0].id), { body: { action: "mark-read" } });
    if (mark) sim.check("A message can be marked as read", mark.status === 200, mark.error);
    const denied = await editor.call("GET", records("form-submissions"));
    sim.check("Editors don't see private messages unless allowed", denied.status === 403, denied.status);
  });
  await sim.run("A bot floods the form", async () => {
    if (!sim.mood.flood) return;
    const bot = visitorOf(sim, 200, "fibre");
    const results = [];
    for (let i = 0; i < 12; i++) results.push((await bot.call("POST", "/forms/submit", { body: { form: "contact", name: "Flood", email: "same@spam.example", message: `#${i}` } })).status);
    sim.check("The flood is stopped", results.filter((status) => status === 429).length >= 6, results);
    const person = await visitorOf(sim, 201, "fibre").call("POST", "/forms/submit", { body: { form: "contact", name: "Real", email: "real@visitor.example", message: "Hello" } });
    sim.check("Everyone else can still write", person.status === 201, person.error);
  });
}

const taken = (bookings, resource, start, until) => bookings.filter((b) => b.resource === resource && b.start < until && (b.until ?? b.end) > start);
/** Our own count, not the platform's: at every start, no resource may hold more than there is. */
function overbooked(availability, bookings) {
  const limitOf = (b) => availability.type === "appointments" ? availability.atOnce : availability.type === "sessions" ? availability.times.find(({ id }) => id === b.resource)?.slots : availability.items.find(({ id }) => id === b.resource)?.quantity;
  return bookings.filter((b) => {
    const until = new Date(Date.parse(b.start + "Z") + 60_000).toISOString().slice(0, 16);
    return taken(bookings, b.resource, b.start, until).reduce((sum, other) => sum + other.amount, 0) > (limitOf(b) ?? 0);
  });
}
function requests(availability, { now, busy }, random, count, sameTime) {
  const list = [];
  for (let i = 0; i < count; i++) {
    const n = sameTime ? 0 : i;
    const date = forms.addDays(now, 3 + (sameTime ? 0 : random.between(0, 20)));
    if (availability.type === "multi-day") {
      const item = availability.items[sameTime ? 0 : random.between(0, availability.items.length - 1)];
      let start = date;
      if (availability.times) while (forms.weekday(start) === 7) start = forms.addDays(start, 1);
      let end = forms.addDays(start, availability.minimum + (sameTime ? 0 : random.between(0, 2)));
      if (availability.times) { while (forms.weekday(end) === 7) end = forms.addDays(end, 1); list.push({ start: `${start}T09:00`, end: `${end}T09:00`, item: item.id }); }
      else list.push({ start, end, item: item.id, ...(item.people && { people: item.people.max }) });
      continue;
    }
    const people = availability.type === "sessions" ? random.between(1, 4) : forms.asksPeople(availability) ? availability.items[0].people.max : undefined;
    const service = availability.type === "appointments" ? availability.services[n % availability.services.length].id : undefined;
    const item = availability.chooseItem ? availability.items[0].id : undefined;
    for (let d = 0; d < 9; d++) {
      const times = forms.bookableTimes(availability, { date: forms.addDays(date, d), service, people, item }, { now, busy }).filter(({ free }) => free);
      if (!times.length) continue;
      const time = sameTime ? times[0] : random.pick(times);
      list.push({ start: time.start, ...(availability.type === "reservations" && { end: time.end }), ...(service && { service }), ...(people && { people }), ...(item && { item }) });
      break;
    }
  }
  return list;
}

export async function bookings(sim) {
  const { admin, blueprint, random } = sim;
  if (!blueprint.booking) return;
  const form = "custom-booking";
  let n = 50;
  const see = (visitor) => visitor.must("GET", `/forms/availability?form=${form}`);
  const revision = (await visitorOf(sim, 49, "fibre").must("GET", `/forms/definitions?form=${form}`).then((data) => data.definition ?? data.form ?? data)).revision;
  const book = (visitor, booking, key = uuid(), more = {}) => visitor.call("POST", "/forms/submit", { headers: { "idempotency-key": key }, body: { form, revision, name: "Guest", email: `g${visitor.address}@visitor.example`, fields: { notes: "" }, booking, ...more } });
  const held = async () => {
    const all = [];
    for (let offset = 0; ; offset += 100) {
      const page = await admin.must("GET", `${records("form-submissions")}?limit=100&offset=${offset}`);
      all.push(...page.records);
      if (!page.records.length || all.length >= page.total) break;
    }
    return all.filter(({ values }) => values.booking).map(({ id, values }) => ({ id, ...JSON.parse(values.booking) })).filter(({ status }) => status !== "cancelled");
  };
  await sim.run("Visitors book", async () => {
    const context = await see(visitorOf(sim, n));
    const wanted = requests(context.availability, context, random, 6, false);
    sim.check("There is something to book", wanted.length > 0, context.availability);
    for (const booking of wanted) {
      const visitor = visitorOf(sim, n++);
      const result = await book(visitor, booking);
      sim.check("A free time can be booked", result.status === 201 || result.error?.code === "booking_full", { booking, error: result.error });
    }
    sim.check("Nothing is booked twice over", !overbooked(blueprint.booking, await held()).length, overbooked(blueprint.booking, await held()));
  });
  await sim.run("Everyone wants the same time", async () => {
    const context = await see(visitorOf(sim, n, "fibre"));
    const crowd = requests(context.availability, context, random, 14, true);
    const before = (await held()).length;
    const results = await Promise.all(crowd.map((booking) => book(visitorOf(sim, n++), booking)));
    const booked = results.filter(({ status }) => status === 201).length;
    sim.check("People who are too late hear so", results.every(({ status, error }) => status === 201 || (status === 409 && error.code === "booking_full")), results.map(({ status, error }) => [status, error?.code, error?.message]));
    const after = await held();
    sim.check("Every confirmed booking exists", after.length === before + booked, { before, booked, after: after.length });
    sim.check("The rush never overbooks", !overbooked(blueprint.booking, after).length, overbooked(blueprint.booking, after));
    sim.count("bookings", after.length);
  });
  await sim.run("Visitors book what they shouldn't", async () => {
    const visitor = visitorOf(sim, 240, "fibre");
    const { now } = await see(visitor);
    const day = forms.addDays(now, 5);
    for (const [what, booking] of [["yesterday", { start: `${forms.addDays(now, -1)}T10:00`, end: `${forms.addDays(now, 1)}T10:00` }], ["ten years ahead", { start: `${forms.addDays(now, 3650)}T10:00` }], ["nonsense", { start: "tomorrow" }], ["minus three people", { start: `${day}T12:00`, people: -3 }], ["31 February", { start: "2027-02-31T10:00" }], ["nothing", {}], ["an end before the start", { start: `${day}T12:00`, end: `${day}T10:00`, item: "r0", people: 1 }]]) {
      const result = await book(visitor.with({ address: `100.127.${sim.number & 255}.${random.between(1, 250)}` }), booking);
      sim.check(`Booking ${what} is refused with a reason`, result.status === 400 && result.error.message, result);
    }
  });
  await sim.run("Staff move and cancel bookings", async () => {
    const [first] = await held();
    if (!first) return;
    const cancel = () => admin.call("POST", `/cms/bookings/${first.id}`, { body: { action: "cancel" } });
    const results = await Promise.all([cancel(), cancel()]);
    sim.check("Cancelling twice at once is harmless", (results.some(({ status }) => status === 200) || sim.counts.retriesAfterLostConnection) && results.every(({ status }) => status < 500) && !(await held()).some(({ id }) => id === first.id), results.map(({ status, error }) => [status, error]));
    const context = await see(visitorOf(sim, 241));
    const again = await book(visitorOf(sim, 242), { start: first.type === "multi-day" && !blueprint.booking.times ? first.start.slice(0, 10) : first.start, ...(["reservations", "multi-day"].includes(first.type) && { end: first.type === "multi-day" && !blueprint.booking.times ? first.end.slice(0, 10) : first.end }), ...(first.people && { people: first.people }), ...(first.service && { service: first.service.id }), ...(first.item && (blueprint.booking.chooseItem || first.type === "multi-day") && { item: first.item.id }) });
    sim.check("The freed time can be booked again", again.status === 201 || (again.status === 409 && sim.mood.crowded), { again, context: context.busy.length });
    const [another] = (await held()).reverse();
    const [to] = requests(context.availability, await see(visitorOf(sim, 243)), random, 1, false);
    const moved = to && await admin.call("POST", `/cms/bookings/${another.id}`, { body: { action: "move", booking: { ...to, ...(another.service && { service: another.service.id }) } } });
    if (moved) sim.check("A booking can be moved", moved.status === 200 || [400, 409].includes(moved.status), moved.error);
    sim.check("Moving never overbooks", !overbooked(blueprint.booking, await held()).length, "overbooked");
  });
  await sim.run("Close a day that has bookings", async () => {
    const [first] = await held();
    if (!first) return;
    const path = `${sim.siteBase}/forms`;
    const current = await admin.must("GET", path);
    const date = first.start.slice(0, 10);
    const saved = await admin.call("PATCH", path, { body: { expectedVersion: current.version, definitions: current.definitions.map((entry) => entry.id === form ? { ...entry, availability: { ...entry.availability, closed: [{ date }] } } : entry) } });
    sim.check("A day can be closed", saved.status === 200 || saved.status === 409, saved.error);
    sim.check("The bookings of that day are still there", (await held()).some(({ id }) => id === first.id), first);
    const result = await book(visitorOf(sim, 244), { start: first.type === "multi-day" && !blueprint.booking.times ? date : first.start, end: first.end.slice(0, blueprint.booking.times || first.type !== "multi-day" ? 16 : 10), ...(first.people && { people: first.people }), ...(first.service && { service: first.service.id }), ...(first.item && { item: first.item.id }) });
    sim.check("Nobody can book the closed day", result.status === 400 || result.status === 409, result);
  });
}

export async function members(sim) {
  const { admin, blueprint, owner } = sim;
  if (!blueprint.levels) return;
  const ids = blueprint.levels.map(slugify);
  const policyOwner = owner.with({ workspace: sim.key, site: sim.slug });
  await sim.run("Set up membership levels", async () => {
    const { policy, version } = await policyOwner.must("GET", "/cms/member-policy");
    const next = { ...policy, signup: [ids[0]], permissions: [...new Set([...(policy?.permissions ?? []), "library.read", "inner.read"])], roles: [...(policy?.roles ?? []).filter(({ id }) => !ids.includes(id)), { id: ids[0], label: blueprint.levels[0], permissions: ["library.read"], assignable: true }, { id: ids[1], label: blueprint.levels[1], permissions: ["inner.read"], includes: [ids[0]], assignable: true }],
      resources: [{ key: "library", permission: "library.read", content: { text: "For members" } }, { key: "inner", permission: "inner.read", content: { text: "For the inner circle" } }] };
    const saved = await policyOwner.call("PUT", "/cms/member-policy", { body: { version: version ?? 0, policy: next } });
    if (saved.status !== 200 && !(saved.status === 409 && sim.counts.retriesAfterLostConnection)) throw new Error(JSON.stringify(saved.error));
  });
  await sim.run("People join", async () => {
    sim.people = [];
    for (let i = 0; i < 4; i++) {
      const person = visitorOf(sim, 100 + i);
      const body = { name: `Member ${i}`, email: `m${i}@${sim.key}.example`, password: "a long enough password" };
      const join = () => person.call("POST", "/auth/sign-up", { body });
      const results = i === 0 && sim.mood.clicks === "double" ? await Promise.all([join(), join()]) : [await join()];
      const ok = results.find(({ status }) => status < 300);
      if (ok) person.token = ok.data.token;
      else await person.signIn(body.email, body.password, "shop");
      sim.count("signUpShownAsTaken", results.filter(({ status }) => status === 409).length);
      sim.people.push(Object.assign(person, { email: body.email, password: body.password }));
    }
    const { length } = await admin.must("GET", "/cms/people");
    sim.check("Each person has one account", length === 4, length);
    const typo = await visitorOf(sim, 110).call("POST", "/auth/sign-in", { body: { email: sim.people[0].email, password: "wrong", scope: "shop" } });
    sim.check("A wrong password is refused", typo.status === 401, typo);
    const caps = await visitorOf(sim, 111).call("POST", "/auth/sign-in", { body: { email: ` ${sim.people[0].email.toUpperCase()} `, password: sim.people[0].password, scope: "shop" } });
    sim.check("Capitals and spaces in an email don't lock people out", caps.status === 200, caps.error);
  });
  await sim.run("Members open what they may", async () => {
    const [a, b] = sim.people;
    sim.check("A new member opens the library", (await a.call("GET", "/auth/resources/library")).status === 200, "library");
    sim.check("But not the inner area", (await a.call("GET", "/auth/resources/inner")).status === 403, "inner");
    sim.check("A stranger opens nothing", (await visitorOf(sim, 112).call("GET", "/auth/resources/library")).status === 401, "stranger");
    const roster = await admin.must("GET", "/cms/members");
    const row = roster.members.find(({ email }) => email === b.email);
    const up = await admin.call("PATCH", "/cms/members", { body: { id: row.id, roles: [ids[1]], suspended: false, version: row.version, policyVersion: roster.policyVersion } });
    sim.check("A member can move up", up.status === 200 || (up.status === 409 && sim.counts.retriesAfterLostConnection), up.error);
    sim.check("And opens both", (await b.call("GET", "/auth/resources/inner")).status === 200 && (await b.call("GET", "/auth/resources/library")).status === 200, "both");
    const next = (await admin.must("GET", "/cms/members")).members.find(({ email }) => email === b.email);
    const off = await admin.call("PATCH", "/cms/members", { body: { id: next.id, roles: next.roles, suspended: true, version: next.version, policyVersion: roster.policyVersion } });
    sim.check("A member can be suspended", off.status === 200 || (off.status === 409 && sim.counts.retriesAfterLostConnection), off.error);
    sim.check("A suspended member is out at once, with the session still open", (await b.call("GET", "/auth/resources/library")).status !== 200, "suspended");
    const staff = await a.call("GET", records(blueprint.collections[0].id));
    sim.check("A member's session doesn't open Source", staff.status === 401 || staff.status === 403, staff.status);
  });
}

export async function shop(sim) {
  const { admin, blueprint, editor } = sim;
  if (!blueprint.products) return;
  const stock = new Map(), prices = new Map();
  await sim.run("Fill the shop", async () => {
    const ids = [];
    for (const category of new Set(blueprint.products.map((product) => product.category))) {
      const row = await createItem(sim, admin, "product-categories", { name: category, slug: category });
      sim.expected.set(row.id, { collection: "product-categories", values: row.values }); ids.push(row.id);
    }
    for (const [i, product] of blueprint.products.entries()) {
      const slug = slugify(product.title);
      const row = await createItem(sim, admin, "products", { ...product, slug, sku: `SKU-${i}`, currency: sim.currency, availability: "in_stock", shortDescription: "Made well." });
      stock.set(slug, { id: row.id, left: product.inventory }); prices.set(slug, product.price);
      sim.expected.set(row.id, { collection: "products", values: row.values }); ids.push(row.id);
    }
    const outcome = await publish(sim, admin, ids);
    sim.check("The shop opens", outcome.live, outcome.status);
    const { products } = await visitorOf(sim, 120).must("GET", "/shop/products");
    sim.check("Every product is for sale", products.length === stock.size, products.map(({ slug }) => slug));
    for (const { price, slug } of products) sim.check("At the right price", price === prices.get(slug), [slug, price]);
  });
  const address = { name: "Ann", address: "1 Road", city: "Town", postalCode: "8001", country: "ZA", method: "domestic" };
  const buyer = async (n) => {
    const person = visitorOf(sim, n);
    const body = { name: `Buyer ${n}`, email: `b${n}@${sim.key}.example`, password: "a long enough password" };
    const made = await person.call("POST", "/auth/sign-up", { body });
    if (made.status < 300) person.token = made.data.token; else await person.signIn(body.email, body.password, "shop");
    return Object.assign(person, { email: body.email });
  };
  const order = (person, lines, key = `simulated:${uuid()}`, more = {}) => person.call("POST", "/shop/checkout", { headers: { "idempotency-key": key }, body: { lines, customer: { name: "Ann", email: person.email ?? "guest@visitor.example" }, shipping: address, billing: { name: "Ann", address: "1 Road", city: "Town", postalCode: "8001", country: "ZA" }, paymentMethod: "card", ...more } });
  const left = async (slug) => (await admin.must("GET", record("products", stock.get(slug).id))).values.inventory;
  let orders = 0;
  await sim.run("People buy", async () => {
    const person = await buyer(130);
    sim.shopper = person;
    const [slug] = [...stock].sort((x, y) => y[1].left - x[1].left)[0];
    const key = `simulated:${uuid()}`;
    const clicks = sim.mood.clicks === "double" ? 3 : 1;
    const results = await Promise.all(Array.from({ length: clicks }, () => order(person, [{ slug, quantity: 2 }], key)));
    const numbers = new Set(results.filter(({ status }) => status === 201).map(({ data }) => data.order?.orderNumber));
    sim.check("Pressing Pay again and again makes one order", numbers.size === 1, results.map(({ status, error, data }) => [status, error, data?.order?.orderNumber]));
    orders += 1; stock.get(slug).left -= 2;
    const [placed] = results.filter(({ status }) => status === 201);
    if (placed) {
      const { total, subtotal } = placed.data.order.breakdown ?? placed.data.order.totals ?? placed.data.order;
      sim.check("The total is a real amount of money", Number.isFinite(total) && total > 0 && Math.abs(total * 100 - Math.round(total * 100)) < 1e-6, { total, subtotal });
      const mine = await person.must("GET", "/shop/orders");
      sim.check("The buyer sees the order", mine.orders.some(({ orderNumber }) => numbers.has(orderNumber)), mine.orders.length);
      const other = await buyer(131);
      const peek = await other.call("GET", `/shop/orders/${[...numbers][0]}`);
      sim.check("Nobody else can open it", peek.status === 404 || peek.status === 403, peek.status);
    }
    sim.check("Stock went down once", await left(slug) === stock.get(slug).left, { left: await left(slug), expected: stock.get(slug).left });
  });
  await sim.run("Everyone buys the last one", async () => {
    const [slug, item] = [...stock].sort((x, y) => x[1].left - y[1].left)[0];
    const crowd = await Promise.all(Array.from({ length: Math.min(item.left + 4, 9) }, (_, i) => buyer(140 + i)));
    const results = await Promise.all(crowd.map((person) => order(person, [{ slug, quantity: 1 }])));
    const sold = results.filter(({ status }) => status === 201).length;
    sim.check("Exactly what is in stock is sold", sold === Math.min(item.left, crowd.length), { sold, stock: item.left, answers: results.map(({ status, error }) => [status, error?.code]) });
    sim.check("The others hear why", results.filter(({ status }) => status !== 201).every(({ error, status }) => status < 500 && /stock|left|available|sold/i.test(error.message)), results.map(({ error }) => error?.message));
    item.left -= sold; orders += sold;
    sim.check("Stock never goes below zero", await left(slug) === item.left && item.left >= 0, await left(slug));
  });
  await sim.run("Buy in silly ways", async () => {
    const person = sim.shopper;
    const [slug] = [...stock].find(([, item]) => item.left > 0) ?? [];
    if (!slug) return;
    for (const [what, lines, more] of [["zero", [{ slug, quantity: 0 }]], ["minus one", [{ slug, quantity: -1 }]], ["half", [{ slug, quantity: 0.5 }]], ["a million", [{ slug, quantity: 1e6 }]], ["nothing", []], ["a product that doesn't exist", [{ slug: "nope", quantity: 1 }]], ["with a made-up discount", [{ slug, quantity: 1 }], { discountCode: "FREE100" }], ["at another price", [{ slug, quantity: 1, price: 0.01 }]], ["without a country", [{ slug, quantity: 1 }], { shipping: { ...address, country: "" } }]]) {
      const result = await order(person, lines, undefined, more);
      if (what === "at another price" && result.status === 201) { const { order: made } = result.data; sim.check("The buyer can't choose the price", JSON.stringify(made).includes(String(prices.get(slug))), made); orders++; stock.get(slug).left--; }
      else sim.check(`Buying ${what} is refused`, result.status >= 400 && result.status < 500, result);
    }
  });
  await sim.run("Use a discount once", async () => {
    const [slug, item] = [...stock].sort((x, y) => y[1].left - x[1].left)[0];
    if (item.left < 4) return;
    const code = await admin.call("POST", records("discount-codes"), { body: { values: { code: "ONCE10", description: "", discountType: "percentage", amount: 10, usageLimit: 1, active: true } } });
    sim.check("A discount code can be made", code.status === 200 || code.status === 201 || sim.counts.retriesAfterLostConnection, code.error);
    const crowd = await Promise.all([150, 151, 152].map(buyer));
    const results = await Promise.all(crowd.map((person) => order(person, [{ slug, quantity: 1 }], undefined, { discountCode: "once10" })));
    const sold = results.filter(({ status }) => status === 201).length;
    sim.check("A code for one use works once", sold === 1, results.map(({ status, error }) => [status, error?.message]));
    orders += sold; item.left -= sold;
  });
  await sim.run("Staff handle the orders", async () => {
    const all = await admin.must("GET", `${records("orders")}?limit=100`);
    sim.check("Every sale is an order, once", all.total === orders, { stored: all.total, orders });
    const [row] = all.records;
    const cheat = await admin.call("PUT", record("orders", row.id), { body: { expectedModifiedAt: row.modifiedAt, record: { ...row, values: { ...row.values, total: 1 } } } });
    const after = await admin.must("GET", record("orders", row.id));
    sim.check("Nobody can rewrite what was paid", after.values.total === row.values.total, cheat);
    const seen = await editor.call("GET", records("orders"));
    sim.count(`editorSeesOrders${seen.status}`);
    for (const [slug, item] of stock) sim.check("The stock adds up at the end of the day", await left(slug) === item.left, { slug, stored: await left(slug), counted: item.left });
  });
  await sim.run("Change a price while someone pays", async () => {
    const [slug, item] = [...stock].sort((x, y) => y[1].left - x[1].left)[0];
    if (item.left < 3) return;
    const current = await admin.must("GET", record("products", item.id));
    const [sale, save] = await Promise.all([order(sim.shopper, [{ slug, quantity: 1 }]), saveItem(sim, admin, "products", current, { shortDescription: "New words." })]);
    if (sale.status === 201) { item.left--; orders++; }
    sim.check("An edit during a sale doesn't put stock back", await left(slug) === item.left, { stored: await left(slug), counted: item.left, save: save.status, sale: sale.status });
  });
}

export async function switches(sim) {
  const { blueprint, owner, random } = sim;
  const path = `${sim.siteBase}/features`;
  const visitor = visitorOf(sim, 160);
  await sim.run("Switch features off and on", async () => {
    const { inUse } = await owner.must("GET", path);
    for (const feature of sim.features) {
      const rest = sim.features.filter((entry) => entry !== feature && !(feature === "auth" && entry === "order-history"));
      const off = await owner.call("PATCH", path, { body: { features: rest } });
      if (inUse?.[feature]) sim.check("A feature with data in it isn't switched off by accident", off.status === 409 && off.error.message.length > 20, [feature, off]);
      else {
        sim.check("An unused feature can be switched off", off.status === 200 || (off.status >= 400 && off.status < 500), [feature, off.error]);
        sim.count(`off:${feature}:${off.status}`);
      }
      const on = await owner.call("PATCH", path, { body: { features: sim.features } });
      sim.check("And on again", on.status === 200, [feature, on.error]);
    }
    const { features } = await owner.must("GET", path);
    sim.check("Everything is as it was", [...features].sort().join() === [...sim.features].sort().join(), features);
    await wait(5200);
    if (!sim.features.includes("commerce")) sim.check("A shop that is off doesn't exist for visitors", (await visitor.call("GET", "/shop/products")).status === 404, "shop");
    if (!sim.features.includes("auth")) sim.check("Accounts that are off can't be made", (await visitor.call("POST", "/auth/sign-up", { body: { name: "A", email: "a@visitor.example", password: "a long enough password" } })).status === 404, "auth");
  });
  await sim.run("Turn on one more feature later", async () => {
    if (sim.features.includes("commerce") || !random.chance(0.35)) return;
    const more = [...new Set([...sim.features, "auth", "commerce", "order-history"])];
    const on = await owner.call("PATCH", path, { body: { features: more } });
    sim.check("A shop can be added to a running website", on.status === 200, on.error);
    const rows = await visitor.must("GET", `/content/collections/${blueprint.collections[0].id}/records?limit=500`);
    sim.check("The content is still there", rows.total > 0 || !sim.live.some((id) => sim.expected.get(id).collection === blueprint.collections[0].id), rows.total);
    const off = await owner.call("PATCH", path, { body: { features: sim.features } });
    sim.check("And taken off again while it is empty", off.status === 200, off.error);
  });
  await sim.run("Remove a field that has content", async () => {
    const current = await owner.must("GET", `${sim.siteBase}/schema`);
    const target = current.collections.find(({ fields }) => fields.length);
    if (!target) return;
    const removed = await owner.call("PATCH", `${sim.siteBase}/schema`, { body: { expectedVersion: current.version, collections: current.collections.map((entry) => entry === target ? { ...entry, fields: entry.fields.slice(1) } : entry) } });
    sim.check("Content isn't lost by removing a field", [400, 409, 422].includes(removed.status), removed);
    const whole = await owner.call("PATCH", `${sim.siteBase}/schema`, { body: { expectedVersion: current.version, collections: [] } });
    sim.check("Or by removing everything", [400, 409, 422].includes(whole.status), whole);
  });
}

export async function lifecycle(sim) {
  const { admin, blueprint, owner } = sim;
  await sim.run("Archive the website and bring it back", async () => {
    if (!sim.mood.archive) return;
    const visitor = visitorOf(sim, 170, "fibre");
    const before = await visitor.must("GET", `/content/collections/${blueprint.collections[0].id}/records?limit=500`);
    const refused = await admin.call("DELETE", sim.siteBase);
    sim.count(`clientAdminArchives${refused.status}`);
    if (refused.status !== 200 && !(refused.status === 404 && sim.counts.retriesAfterLostConnection)) await owner.must("DELETE", sim.siteBase);
    await wait(5200);
    const gone = await visitor.call("GET", "/site/revision");
    sim.check("An archived website stops answering", gone.status === 404, gone.status);
    const back = await owner.call("POST", `${sim.siteBase}/restore`, { body: {} });
    sim.check("It can be brought back", back.status === 200 || sim.counts.retriesAfterLostConnection, back.error);
    await wait(5200);
    const after = await visitor.must("GET", `/content/collections/${blueprint.collections[0].id}/records?limit=500`);
    sim.check("With everything on it", after.total === before.total, [before.total, after.total]);
  });
  await sim.run("Copy the website", async () => {
    if (!sim.mood.copy) return;
    const made = await owner.call("POST", `${sim.siteBase}/duplicate`, { body: { name: "Copy", slug: "copy" } });
    if (made.status >= 300 && !(made.error.code === "address_taken" && sim.counts.retriesAfterLostConnection)) return sim.check("A website can be copied", false, made.error);
    const copy = owner.with({ workspace: sim.key, site: "copy" });
    const { collections } = await owner.must("GET", `${sim.base}/sites/copy/schema`);
    sim.check("The copy has the same structure", collections.length === blueprint.collections.length, collections.length);
    const rows = await copy.must("GET", records(blueprint.collections[0].id));
    sim.check("And none of the content", rows.total === 0, rows.total);
  });
}

export async function lastLook(sim) {
  await sim.run("Look everything over at the end", async () => {
    for (const [id, item] of sim.expected) {
      if (item.collection === "products" || item.collection === "product-categories") continue;
      const now = await sim.admin.must("GET", record(item.collection, id));
      const lost = Object.entries(item.values).filter(([key, value]) => key !== "modifiedAt" && now.values[key] !== value);
      sim.check("Every item still says what its last editor wrote", !lost.length, lost.slice(0, 3).map(([key, value]) => [key, value, now.values[key]]));
    }
  });
}
