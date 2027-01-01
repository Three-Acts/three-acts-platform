import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { paymentNoticePath, paymentSignatureHeader, signPaymentMessage, verifyPaymentMessage, websitePaymentPaths } from "../src/contracts/commerce/website-payments.ts";
import { sampleAgency, SAMPLE_PEOPLE } from "../src/domains/agency/sample.ts";
import { signSessionToken } from "../src/domains/auth/server/index.ts";
import { dispatch } from "../src/http/dispatch.ts";
import { updateSystemRecord } from "../src/services/cms/service.ts";
import { unsettledPayments } from "../src/services/finance/unsettled.ts";
import { stageReviewed } from "../src/services/publishing/staging.ts";
import { getServiceClient } from "../src/services/supabase.ts";
import { requestScope, withWorkspace } from "../src/services/workspaces.ts";

// Two shops in one database, through real HTTP requests, the API and SQL.
// Only the PostgREST transport is supplied here. Nothing leaves this machine.
const socket = process.argv[2];
assert.match(socket, /^\/tmp\/source-shared\.[a-zA-Z0-9]+$/);
const query = sql => execFileSync("psql", ["-X", "-qAt", "-h", socket, "-U", "fixture", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "postgres"],
  { input: sql, encoding: "utf8", stdio: "pipe" }).trim();
const literal = value => value == null ? "null" : "'" + String(value).replaceAll("'", "''") + "'";
const realFetch = globalThis.fetch;
const procedures = new Set(["source_cms", "source_forms", "source_history", "source_staging", "source_schema_guard", "source_shop", "source_members", "source_member_reserve", "source_shop_install", "source_shop_publish", "source_shop_notify", "source_automation", "source_form_submit", "source_bookings", "source_delete_person"]);
/** What happens between a product being read and written, once. */
let beforeProductWrite;
/** The shop's website project. `build` is the deployment that the last request started. */
let build;
let refuseBuild = false;
function hosting({ pathname }, init) {
  if (pathname === "/v1/integrations/deploy/prj_shop/rebuild") {
    if (refuseBuild) return Response.json({}, { status: 500 });
    build = { uid: `dpl_shop${randomUUID().slice(0, 8)}`, readyState: "BUILDING", createdAt: Date.now(), projectId: "prj_shop" };
    return Response.json({ job: { id: "job" } });
  }
  assert.equal(init.headers.Authorization, "Bearer fixture-hosting");
  if (pathname === "/v9/projects/prj_shop") return Response.json({ id: "prj_shop", name: "shop" });
  if (pathname === "/v9/projects/prj_shop/domains") return Response.json({ domains: [{ name: "shop.example.org", verified: true }] });
  if (pathname === "/v6/domains/shop.example.org/config") return Response.json({ misconfigured: false });
  if (pathname === "/v6/deployments") return Response.json({ deployments: build ? [build] : [] });
  if (build && pathname === "/v13/deployments/" + build.uid) return Response.json(build);
  return Response.json({}, { status: 404 });
}
globalThis.fetch = async (url, init) => {
  const target = new URL(url);
  if (target.hostname === "127.0.0.1") return realFetch(url, init);
  if (target.origin === "https://api.vercel.com") return hosting(target, init);
  assert.equal(target.origin, "https://shared.invalid");
  const json = result => new Response(result || "null", { headers: { "Content-Type": "application/json" } });
  if (target.pathname === "/rest/v1/agency_documents") {
    if (init.method === "GET") {
      return json(query("select jsonb_agg(jsonb_build_object('version',version,'document',document)) from public.agency_documents where id='agency';"));
    }
    const { version, document } = JSON.parse(init.body);
    return json(query(`update public.agency_documents set document=${literal(JSON.stringify(document))},version=${version}
      where id='agency' and version=${version - 1} returning jsonb_build_array(jsonb_build_object('version',version));`) || "[]");
  }
  const method = target.pathname.split("/").at(-1);
  assert.ok(target.pathname.startsWith("/rest/v1/rpc/") && procedures.has(method), target.pathname);
  const sent = JSON.parse(init.body);
  if (beforeProductWrite && sent.operation === "update" && sent.input.table === "products") {
    const interrupt = beforeProductWrite;
    beforeProductWrite = undefined;
    await interrupt();
  }
  const args = Object.entries(sent).map(([name, value]) =>
    `${name}=>${literal(value && typeof value === "object" ? JSON.stringify(value) : value)}`);
  try {
    return json(query(`set role service_role; select to_json(public.${method}(${args.join(",")}));`));
  } catch (error) {
    const [, code, message] = /ERROR:\s+([A-Z0-9]{5}): (.*)/.exec(error.stderr) ?? [];
    // PostgREST reports a missing function with its own code.
    const status = code === "42883" ? 404 : code?.startsWith("PT") ? Number(code.slice(2)) : 400;
    return Response.json({ code: code === "42883" ? "PGRST202" : code ?? "XX000", message: message ?? "Refused" }, { status });
  }
};
Object.assign(process.env, {
  AGENCY_SUPABASE_URL: "https://shared.invalid", AGENCY_SUPABASE_SERVICE_ROLE_KEY: "fixture",
  AUTH_SECRET: "fixture-auth-secret", CMS_ORIGIN: "https://source.example.test"
});
process.env.WORKSPACE_CEDAR_HOUSE__SITE_SHOP_SHOP_SAVED_CART = "true";

const doc = sampleAgency();
const current = JSON.parse(query("select document from public.agency_documents where id='agency';"));
for (const w of doc.workspaces) {
  for (const site of w.sites) {
    site.collections = current.workspaces.find(x => x.key === w.key)?.sites.find(x => x.slug === site.slug)?.collections;
  }
}
const shopSite = doc.workspaces.find(x => x.key === "cedar-house").sites.find(x => x.slug === "shop");
shopSite.collections = [...shopSite.collections ?? [], { id: "custom-news", label: "News", fields: [] }];
query(`update public.agency_documents set document=${literal(JSON.stringify(doc))}, version=version+1 where id='agency';`);

const server = createServer(dispatch);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const session = person => signSessionToken({ sub: person.id, email: person.email, name: person.name, scope: "cms", ttlSeconds: 600 }, process.env.AUTH_SECRET).token;
const owner = session(SAMPLE_PEOPLE.cameron);
const admin = session(SAMPLE_PEOPLE.hannah);
const editor = session(SAMPLE_PEOPLE.daniel);
async function call(method, path, { token, site = "shop", workspace = "cedar-house", body, key, headers, status = 200 } = {}) {
  const response = await realFetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
    method, body: body && JSON.stringify(body),
    headers: { "Content-Type": "application/json", "x-workspace": workspace, "x-site": site, ...headers,
      ...(token && { Authorization: "Bearer " + token }), ...(key && { "Idempotency-Key": key }) }
  });
  const result = await response.json();
  assert.equal(response.status, status, `${method} ${site} ${path} ${JSON.stringify(result)}`);
  return result.ok ? result.data : result.error;
}
const site = (slug, workspace = "cedar-house") => `/cms/agency/workspaces/${workspace}/sites/${slug}`;
const records = id => `/cms/collections/${id}/records`;
const schemaOf = (slug, workspace = "cedar-house") => query(`select schema_name from source_private.shops where workspace=${literal(workspace)} and site=${literal(slug)};`);
const shops = () => Number(query("select count(*) from source_private.shops;"));
// Every row of one shop, so any change shows.
const contents = shop => query(query(`select string_agg(format('select %L, md5(coalesce(string_agg(t::text,''|'' order by t::text),'''')) from %I.%I t',relname,relnamespace::regnamespace,relname),' union all ' order by relname) from pg_class where relkind='r' and relnamespace=${literal(shop)}::regnamespace;`) + " order by 1;");
const features = ["auth", "commerce", "forms", "order-history"];
/** Every shop that is closed now closed two minutes ago, so the test doesn't have to wait. */
const closedEarlier = () => {
  const document = JSON.parse(query("select document from public.agency_documents where id='agency';"));
  const { sites, archivedSites } = document.workspaces.find(x => x.key === "cedar-house");
  const at = new Date(Date.now() - 2 * 60_000).toISOString();
  for (const entry of archivedSites) entry.archivedAt = at;
  for (const entry of sites) if (entry.shopOffAt) entry.shopOffAt = at;
  query(`update public.agency_documents set document=${literal(JSON.stringify(document))}, version=version+1 where id='agency';`);
};

try {
  // Turning on a shop ---------------------------------------------------------
  const before = shops();
  await call("GET", "/shop/products", { status: 404 });
  await call("PATCH", site("shop") + "/features", { token: editor, body: { features }, status: 403 });
  await call("PATCH", site("shop") + "/features", { token: admin, body: { features: ["everything"] }, status: 422 });
  assert.equal(shops(), before, "a refused request must not create a shop");

  // Without 006 the features stay off, the message says why, and the CMS works.
  query("alter function public.source_shop_install(text,text,text,text) rename to source_shop_install_off;");
  assert.equal((await call("PATCH", site("shop") + "/features", { token: admin, body: { features }, status: 503 })).code, "shops_not_installed");
  assert.deepEqual((await call("GET", site("shop") + "/features", { token: admin })).features, []);
  await call("GET", "/cms/collections", { token: admin });
  query("alter function public.source_shop_install_off(text,text,text,text) rename to source_shop_install;");

  for (const slug of ["shop", "journal"]) {
    assert.deepEqual((await call("PATCH", site(slug) + "/features", { token: admin, body: { features } })).features, features);
  }
  assert.equal(shops(), before + 2);
  const [a, b] = [schemaOf("shop"), schemaOf("journal")];
  assert.notEqual(a, b);
  await call("PATCH", site("shop") + "/features", { token: admin, body: { features } });
  assert.equal(schemaOf("shop"), a, "saving again keeps the shop");
  assert.ok(!JSON.stringify(await call("GET", "/cms/agency/workspaces/cedar-house", { token: admin })).includes(a), "the schema name stays private");

  // Products, content and one publish -------------------------------------------
  const product = { title: "Teapot", slug: "teapot", sku: "TEA-1", price: 25, currency: "USD", inventory: 5, availability: "in_stock", category: "tableware", shortDescription: "Pours well." };
  const made = await call("POST", records("products"), { token: admin, body: { values: product } });
  const twin = await call("POST", records("products"), { token: admin, site: "journal", body: { values: { ...product, title: "Journal teapot", price: 40 } } });
  assert.deepEqual((await call("GET", records("products"), { token: admin })).records.map(({ id }) => id), [made.id]);
  assert.deepEqual((await call("GET", records("products") + "?search=Tea%2C%20%22pot", { token: admin })).records, []);
  assert.equal((await call("GET", records("products") + "?search=teap&sortKey=title&sortDirection=asc&limit=1", { token: admin })).total, 1);
  await call("GET", `${records("products")}/${twin.id}`, { token: admin, status: 404 });
  await call("PUT", `${records("products")}/${twin.id}`, { token: admin, body: { record: { ...twin, values: { ...twin.values, title: "Taken" } }, expectedModifiedAt: twin.modifiedAt }, status: 404 });
  await call("DELETE", `${records("products")}/${twin.id}`, { token: admin, status: 404 });
  const category = { token: admin, body: { values: { name: "Tableware", slug: "tableware" } } };
  const [shelf, twinShelf] = [await call("POST", records("product-categories"), category), await call("POST", records("product-categories"), { ...category, site: "journal" })];
  const article = await call("POST", records("custom-news"), { token: admin, body: { values: { title: "Opening", slug: "opening" } } });

  const queue = async (slug, items) => {
    const reviewed = [];
    for (const [collectionId, id] of items) {
      const [row] = await call("POST", `/cms/collections/${collectionId}/status`, { token: admin, site: slug, body: { recordIds: [id], publishStatus: "queued_to_publish" } });
      reviewed.push({ collectionId, id: row.id, modifiedAt: row.modifiedAt });
    }
    return reviewed;
  };
  const reviewed = await queue("shop", [["product-categories", shelf.id], ["products", made.id], ["custom-news", article.id]]);
  const untouched = contents(b);
  const live = () => query("select revision from source_private.sites where workspace='cedar-house' and slug='shop';");
  const marker = () => query(`select revision from ${a}.cms_publication;`);
  const first = live();

  // Either half being out of date stops both.
  for (const stale of ["products", "custom-news"]) {
    await call("POST", "/cms/publish", { token: admin, status: 409, body: { reviewed: reviewed.map(row =>
      row.collectionId === stale ? { ...row, modifiedAt: "2026-01-01T00:00:00.000Z" } : row) } });
  }
  // A failure after the products have changed undoes them too.
  query("alter function public.source_cms(text,text,text,text,text,jsonb) rename to source_cms_real;" +
    "create function public.source_cms(ws text,website text,actor_id text,session_nonce text,operation text,input jsonb) returns jsonb language plpgsql security definer as " +
    "$$ begin if operation='commit' and (input->>'publish')::boolean then raise exception 'fixture'; end if; return public.source_cms_real(ws,website,actor_id,session_nonce,operation,input); end $$;" +
    "grant execute on function public.source_cms(text,text,text,text,text,jsonb) to service_role;");
  await call("POST", "/cms/publish", { token: admin, body: { reviewed }, status: 503 });
  query("drop function public.source_cms(text,text,text,text,text,jsonb); alter function public.source_cms_real(text,text,text,text,text,jsonb) rename to source_cms;");
  assert.equal(live(), first);
  assert.equal((await call("GET", "/shop/products")).products.length, 0);

  // Staging gets both reviewed drafts and changes nothing live.
  const secrets = ["SHOP", "JOURNAL"].map(name => `WORKSPACE_CEDAR_HOUSE__SITE_${name}_STAGING_CONTENT_SECRET`);
  const secret = "fixture-staging-secret-".padEnd(40, "x");
  for (const name of secrets) process.env[name] = secret;
  const staged = await withWorkspace({ headers: { "x-workspace": "cedar-house", "x-site": "shop" } }, true, async () => {
    requestScope().editor = { id: SAMPLE_PEOPLE.hannah.id };
    await assert.rejects(stageReviewed(reviewed.map(row => ({ ...row, modifiedAt: "2026-01-01T00:00:00.000Z" }))), { code: "conflict" });
    return stageReviewed(reviewed);
  }, true);
  const stage = slug => call("GET", "/site/staging", { site: slug, headers: { "x-staging-secret": secret } });
  const snapshot = await stage("shop");
  assert.equal(snapshot.revision, staged.revision);
  assert.deepEqual([snapshot.collections.products[0].values.title, snapshot.collections["custom-news"][0].values.title], ["Teapot", "Opening"]);
  assert.ok(!JSON.stringify(await stage("journal")).includes("Teapot"));
  for (const name of secrets) delete process.env[name];
  assert.equal(live(), first);
  assert.equal((await call("GET", "/shop/products")).products.length, 0);

  let published = await call("POST", "/cms/publish", { token: admin, body: { reviewed } });
  assert.equal(published.published, 3);
  assert.deepEqual([live(), marker()], [published.revision, published.revision]);
  assert.equal((await call("GET", "/shop/products")).products[0].title, "Teapot");
  assert.equal((await call("GET", "/content/collections/custom-news/records")).total, 1);
  assert.equal((await call("GET", "/shop/products", { site: "journal" })).products.length, 0);
  assert.equal(contents(b), untouched, "publishing one shop left the other alone");
  // One collection at a time, beside content the earlier suites left in this site's queue.
  for (const [collectionId, id] of [["product-categories", twinShelf.id], ["products", twin.id]]) {
    await call("POST", "/cms/publish", { token: admin, site: "journal", body: { collectionId, reviewed: await queue("journal", [[collectionId, id]]) } });
  }
  assert.equal((await call("GET", "/shop/products/teapot", { site: "journal" })).product.price, 40);
  await call("GET", `${records("products")}/${made.id}/history`, { token: admin });

  // A publish only counts once the website build is live -------------------------
  {
    const hostingKeys = { VERCEL_PROJECT_ID: "prj_shop", VERCEL_TOKEN: "fixture-hosting", VERCEL_DEPLOY_HOOK_URL: "https://api.vercel.com/v1/integrations/deploy/prj_shop/rebuild" };
    for (const [name, value] of Object.entries(hostingKeys)) process.env["WORKSPACE_CEDAR_HOUSE__SITE_SHOP_" + name] = value;
    const item = (collectionId, id) => call("GET", `${records(collectionId)}/${id}`, { token: admin });
    const rename = async (collectionId, id, title) => {
      const row = await item(collectionId, id);
      await call("PUT", `${records(collectionId)}/${id}`, { token: admin, body: { expectedModifiedAt: row.modifiedAt, record: { ...row, values: { ...row.values, title }, publishStatus: "draft" } } });
    };
    const statuses = async () => [(await item("products", made.id)).publishStatus, (await item("custom-news", article.id)).publishStatus];
    const shown = async () => [(await call("GET", "/shop/products")).products[0].title, (await call("GET", "/content/collections/custom-news/records")).records.map(row => row.values.title).sort().join()];
    const versionCount = () => Number(query("select count(*) from source_private.checkpoints where workspace='cedar-house' and site='shop';"));
    const waiting = () => query("select publication is not null from source_private.sites where workspace='cedar-house' and slug='shop';") === "t";
    const toProduction = body => call("POST", "/cms/publish", { token: admin, body: { target: "production", ...body } });
    const askBuild = (revision, status) => call("POST", "/deploy", { token: admin, status, body: { target: "production", revision } });
    const buildStatus = () => call("GET", `/deploy-status?target=production&id=${build.uid}`, { token: admin });
    const count = async (id) => (await call("GET", "/cms/collections", { token: admin })).find(row => row.id === id).queuedCount;

    await rename("products", made.id, "Copper teapot");
    await rename("custom-news", article.id, "Reopening");
    const extra = await call("POST", records("custom-news"), { token: admin, body: { values: { title: "New", slug: "new" } } });
    const renamed = () => queue("shop", [["products", made.id], ["custom-news", article.id], ["custom-news", extra.id]]);
    const [beforeLive, beforeVersions] = [live(), versionCount()];
    const held = await toProduction({ reviewed: await renamed() });
    assert.equal(held.published, 3);
    // The build reads the new content, while editors still see it waiting, in lists and counts too.
    assert.deepEqual(await shown(), ["Copper teapot", "New,Reopening"]);
    assert.deepEqual(await statuses(), ["queued_to_publish", "queued_to_publish"]);
    assert.deepEqual([await count("products"), await count("custom-news")], [1, 2]);
    for (const id of ["products", "custom-news"]) {
      const of = async status => (await call("GET", `${records(id)}?publishStatus=${status}`, { token: admin })).total;
      assert.deepEqual([await of("queued_to_publish"), await of("published")], id === "products" ? [1, 0] : [2, 0]);
    }
    await askBuild(held.revision);
    assert.equal((await buildStatus()).state, "BUILDING");
    assert.equal((await call("POST", "/cms/publish", { token: admin, status: 409, body: { target: "production", reviewed: [] } })).code, "conflict");
    assert.equal((await call("GET", "/cms/publishing", { token: admin })).waiting, "building");
    // A sale, and an edit made during the build, both survive the failure.
    query(`update ${a}.products set inventory=3, published_data=published_data||'{"inventory":3}' where id='${made.id}';`);
    await rename("custom-news", extra.id, "Edited meanwhile");
    build.readyState = "ERROR";
    assert.equal((await buildStatus()).state, "ERROR");
    assert.ok(!waiting());
    assert.deepEqual(await shown(), ["Teapot", "Opening"]);
    assert.deepEqual(await statuses(), ["queued_to_publish", "queued_to_publish"]);
    assert.equal(query(`select published_data->>'inventory' from ${a}.products where id='${made.id}';`), "3");
    const kept = await item("custom-news", extra.id);
    assert.deepEqual([kept.publishStatus, kept.values.title, kept.liveValues], ["draft", "Edited meanwhile", null]);
    assert.deepEqual([live(), marker(), versionCount()], [beforeLive, beforeLive, beforeVersions], "the failed version never happened");

    // The same queue again, now with a build that works.
    const again = await toProduction({ reviewed: await queue("shop", [["products", made.id], ["custom-news", article.id]]) });
    await askBuild(again.revision);
    build.readyState = "READY";
    assert.equal((await buildStatus()).state, "READY");
    assert.ok(!waiting());
    assert.deepEqual(await statuses(), ["published", "published"]);
    assert.deepEqual([await shown(), live(), marker(), versionCount()], [["Copper teapot", "Reopening"], again.revision, again.revision, beforeVersions + 1]);

    // Nobody followed this one. Opening the site settles it.
    await rename("custom-news", article.id, "Unfollowed");
    const unfollowed = await toProduction({ reviewed: await queue("shop", [["custom-news", article.id]]) });
    await askBuild(unfollowed.revision);
    build.readyState = "CANCELED";
    assert.equal((await call("GET", "/cms/publishing", { token: admin })).waiting, "failed");
    assert.deepEqual([await shown(), live()], [["Copper teapot", "Reopening"], again.revision]);

    // A build that is refused gives the queue back at once, and so does an unpublish that didn't get through.
    refuseBuild = true;
    const [leaving] = await call("POST", "/cms/collections/custom-news/status", { token: admin, body: { recordIds: [article.id], publishStatus: "not_published" } });
    const refusedPublish = await toProduction({ reviewed: [{ collectionId: "custom-news", id: leaving.id, modifiedAt: leaving.modifiedAt }] });
    assert.equal((await shown())[1], "");
    await askBuild(refusedPublish.revision, 502);
    refuseBuild = false;
    assert.ok(!waiting());
    assert.equal((await shown())[1], "Reopening");
    assert.equal((await item("custom-news", article.id)).publishStatus, "queued_to_unpublish");
    const [back] = await call("POST", "/cms/collections/custom-news/status", { token: admin, body: { recordIds: [article.id], publishStatus: "draft" } });
    await call("PUT", `${records("custom-news")}/${article.id}`, { token: admin, body: { expectedModifiedAt: back.modifiedAt, record: { ...back, values: { ...back.values, title: "Reopening" }, publishStatus: "draft" } } });
    for (const name of Object.keys(hostingKeys)) delete process.env["WORKSPACE_CEDAR_HOUSE__SITE_SHOP_" + name];
    // What follows expects the shop as it was first published.
    await rename("products", made.id, "Teapot");
    await rename("custom-news", article.id, "Opening");
    await call("DELETE", `${records("custom-news")}/${extra.id}`, { token: admin });
    query(`update ${a}.products set inventory=5, published_data=published_data||'{"inventory":5}' where id='${made.id}';`);
    published = await call("POST", "/cms/publish", { token: admin, body: { reviewed: await queue("shop", [["products", made.id], ["custom-news", article.id]]) } });
  }

  // Restoring the website waits for a publish, which keeps one revision with the shop and changes nothing it sells.
  const renameTeapot = async title => call("PUT", `${records("products")}/${made.id}`, { token: admin, body: {
    expectedModifiedAt: (await call("GET", `${records("products")}/${made.id}`, { token: admin })).modifiedAt,
    record: { ...made, values: { ...made.values, title }, publishStatus: "draft" }
  } });
  // A product without a price is stored without one, and can't go live.
  const unpriced = await call("POST", records("products"), { token: admin, body: { values: { ...product, slug: "unpriced", sku: "TEA-0", price: "" } } });
  assert.deepEqual([unpriced.values.price, query(`select price is null from ${a}.products where id='${unpriced.id}';`)], [null, "t"]);
  assert.match((await call("POST", "/cms/collections/products/status", { token: admin, body: { recordIds: [unpriced.id], publishStatus: "queued_to_publish" }, status: 400 })).message, /Price is required/);
  await call("DELETE", `${records("products")}/${unpriced.id}`, { token: admin });
  await renameTeapot("Unpublished teapot");
  const catalogue = () => query(`select md5(string_agg(t::text,'' order by id)) from ${a}.products t;`);
  const sold = catalogue();
  const newest = async () => (await call("GET", "/cms/history", { token: admin })).versions.filter(({ revision }) => [published.revision, staged.revision].includes(revision));
  assert.deepEqual((await newest()).map(({ revision, event, itemCount }) => [revision, event, itemCount]),
    [[published.revision, "production", 1], [staged.revision, "staging", 1]], "products aren't part of a version");
  const news = async () => (await call("GET", "/content/collections/custom-news/records")).records.map(({ values }) => values.title);
  const edited = await call("GET", `${records("custom-news")}/${article.id}`, { token: admin });
  await call("PUT", `${records("custom-news")}/${article.id}`, { token: admin, body: { expectedModifiedAt: edited.modifiedAt,
    record: { ...edited, values: { ...edited.values, title: "Closing" }, publishStatus: "draft" } } });
  const mistake = await call("POST", "/cms/publish", { token: admin, body: { collectionId: "custom-news", reviewed: await queue("shop", [["custom-news", article.id]]) } });
  assert.deepEqual(await news(), ["Closing"]);
  const { changing } = await call("POST", "/cms/history", { token: admin, body: { revision: published.revision, confirm: true, expectedRevision: mistake.revision } });
  assert.deepEqual(changing.map(({ id }) => id), [article.id]);
  assert.deepEqual([live(), marker(), await news()], [mistake.revision, mistake.revision, ["Closing"]]);
  const restored = await call("POST", "/cms/publish", { token: admin, body: { collectionId: "custom-news", reviewed: await queue("shop", [["custom-news", article.id]]) } });
  assert.deepEqual([live(), marker()], [restored.revision, restored.revision]);
  assert.deepEqual(await news(), ["Opening"]);
  assert.equal(catalogue(), sold);
  assert.equal((await call("GET", "/shop/products")).products[0].title, "Teapot");
  await renameTeapot("Teapot");

  // A web address of a live product, which reviews name it by --------------------
  const cup = await call("POST", records("products"), { token: admin, body: { values: { ...product, title: "Cup", slug: "cup", sku: "CUP-1" } } });
  await call("POST", "/cms/publish", { token: admin, body: { collectionId: "products", reviewed: await queue("shop", [["products", cup.id], ["products", made.id]]) } });
  for (const [slug, title] of [["teapot", "Pours well"], ["cup", "Holds tea"]]) {
    await call("POST", records("product-reviews"), { token: admin, body: { values: { title, product: slug, customerName: "Ada", rating: "5", approved: true } } });
  }
  const reviewed2 = async (slug, status) => (await call("GET", `/shop/products/${slug}/reviews`, { status })).reviews?.map(({ title }) => title);
  const move = async (id, slug, status = 200) => {
    const saved = await call("GET", `${records("products")}/${id}`, { token: admin });
    await call("PUT", `${records("products")}/${id}`, { token: admin, status, body: { expectedModifiedAt: saved.modifiedAt, record: { ...saved, values: { ...saved.values, slug }, publishStatus: "draft" } } });
  };
  const publishBoth = async () => call("POST", "/cms/publish", { token: admin, body: { reviewed: await queue("shop", [["products", made.id], ["products", cup.id], ["custom-news", article.id]]) } });
  await move(made.id, "tea-pot");
  assert.deepEqual(await reviewed2("teapot"), ["Pours well"], "a saved address changes nothing on the website");
  // A draft may use the address meanwhile. Its own rename leaves the live product's reviews alone.
  const draft = await call("POST", records("products"), { token: admin, body: { values: { ...product, title: "Draft", slug: "teapot", sku: "DRAFT-1" } } });
  await move(draft.id, "elsewhere");
  assert.deepEqual(await reviewed2("teapot"), ["Pours well"]);
  await call("DELETE", `${records("products")}/${draft.id}`, { token: admin });
  assert.equal((await publishBoth()).published, 3, "it publishes, together with other items");
  await call("GET", "/shop/products/teapot", { status: 404 });
  assert.deepEqual(await reviewed2("tea-pot"), ["Pours well"]);
  await move(made.id, "teapot");
  await publishBoth();
  // Its reviews move only with a live product, so its new address is published before it is taken down.
  const takeDown = (status) => call("POST", records("products").replace(/records$/, "status"), { token: admin, status, body: { recordIds: [cup.id], publishStatus: "not_published" } });
  await move(made.id, "between");
  await move(cup.id, "teapot");
  await takeDown(400);
  await publishBoth();
  const [cupLeaving] = await takeDown(200);
  // Its reviews can't follow it off the website, so its address stays while it waits.
  await move(cup.id, "cup", 400);
  await call("POST", "/cms/publish", { token: admin, body: { collectionId: "products", reviewed: [{ collectionId: "products", id: cup.id, modifiedAt: cupLeaving.modifiedAt }] } });
  assert.deepEqual([await reviewed2("between"), await reviewed2("teapot")], [["Pours well"], ["Holds tea"]]);
  await move(cup.id, "cup", 400);
  await publishBoth();
  await move(cup.id, "cup");
  await move(made.id, "teapot");
  await publishBoth();
  assert.deepEqual([await reviewed2("teapot"), await reviewed2("cup")], [["Pours well"], ["Holds tea"]]);
  // Two products swap addresses in one publish.
  await move(made.id, "between");
  await move(cup.id, "teapot");
  await move(made.id, "cup");
  await publishBoth();
  assert.deepEqual([await reviewed2("cup"), await reviewed2("teapot")], [["Pours well"], ["Holds tea"]]);
  await move(made.id, "between");
  await move(cup.id, "cup");
  await move(made.id, "teapot");
  await publishBoth();
  assert.deepEqual([await reviewed2("teapot"), await reviewed2("cup")], [["Pours well"], ["Holds tea"]]);
  query(`delete from ${a}.product_reviews; delete from ${a}.products where id='${cup.id}';`);
  // A product comes off at the next publish, together with where its visitors go, and back the same way.
  const teapot = async publishStatus => (await call("POST", "/cms/collections/products/status", { token: admin, body: { recordIds: [made.id], publishStatus,
    ...(publishStatus === "not_published" && { redirect: { targetUrl: "/shop", statusCode: "302" } }) } }))[0];
  const release = async ({ id, modifiedAt }) => call("POST", "/cms/publish", { token: admin, body: { collectionId: "products", reviewed: [{ collectionId: "products", id, modifiedAt }] } });
  const away = async () => (await call("GET", "/content/redirects")).redirects;
  const leaving = await teapot("not_published");
  assert.equal(leaving.publishStatus, "queued_to_unpublish");
  assert.deepEqual([(await call("GET", "/shop/products")).products.length, await away()], [1, []]);
  await release(leaving);
  assert.deepEqual([(await call("GET", "/shop/products")).products, (await away()).map(({ sourcePath, targetUrl, statusCode }) => [sourcePath, targetUrl, statusCode])],
    [[], [["shop/teapot", "/shop", 302]]]);
  await release(await teapot("queued_to_publish"));
  assert.deepEqual([(await call("GET", "/shop/products")).products.length, await away(), live() === marker()], [1, [], true]);

  // Shoppers ---------------------------------------------------------------------
  const other = contents(b);
  const shopper = { name: "Ada", email: "ada@example.test", password: "correct horse battery" };
  const account = await call("POST", "/auth/sign-up", { body: shopper });
  await call("POST", "/auth/sign-in", { site: "journal", body: { ...shopper, scope: "shop" }, status: 401 });
  await call("GET", "/shop/orders", { token: account.token, site: "journal", status: 401 });

  // Signing out ends every login the account has, so a copied token stops working.
  const copied = account.token;
  await call("GET", "/auth/access", { token: copied });
  await call("POST", "/auth/sign-out", { token: copied });
  await call("GET", "/auth/access", { token: copied, status: 401 });
  await call("GET", "/shop/orders", { token: copied, status: 401 });
  account.token = (await call("POST", "/auth/sign-in", { body: { ...shopper, scope: "shop" } })).token;

  const cart = { cart: { lines: [{ slug: "teapot", quantity: 1 }], updatedAt: new Date().toISOString() }, lineRevisions: { teapot: randomUUID() } };
  const saveCart = (revision, status) => call("POST", "/shop/cart", { token: account.token, body: { action: "save", revision, snapshot: cart }, status });
  await saveCart(0);
  await saveCart(1);
  await saveCart(1, 409);
  assert.equal((await call("GET", "/shop/cart", { token: account.token })).saved.revision, 2);

  const checkout = (quantity = 1) => ({
    lines: [{ slug: "teapot", quantity }], customer: { name: "Ada", email: shopper.email }, paymentMethod: "eft",
    shipping: { name: "Ada", address: "1 Road", city: "Cape Town", postalCode: "8001", country: "ZA", method: "domestic" }
  });
  const key = "simulated:" + randomUUID();
  const { order } = await call("POST", "/shop/checkout", { token: account.token, key, body: checkout(2), status: 201 });
  assert.deepEqual((await call("POST", "/shop/checkout", { token: account.token, key, body: checkout(2), status: 201 })).order, order, "a retry is one order");
  assert.deepEqual((await call("GET", "/shop/orders", { token: account.token })).orders.map(row => row.orderNumber), [order.orderNumber]);
  await call("GET", `/shop/orders/${order.orderNumber}`, { token: account.token });
  await call("GET", `/shop/orders/${order.orderNumber}`, { token: account.token, site: "journal", status: 401 });
  assert.equal(query(`select inventory from ${a}.products;`), "3");
  assert.equal(contents(b), other, "a checkout left the other shop alone");

  // Editing a product while it sells ------------------------------------------
  {
    const path = `${records("products")}/${made.id}`;
    const read = () => call("GET", path, { token: admin });
    const save = (from, values, more) => call("PUT", path, { token: admin, body: { expectedModifiedAt: from.modifiedAt, stockFrom: from.values.inventory,
      record: { ...from, values: { ...from.values, ...values }, ...more } } });
    // What a checkout does to stock, without an order.
    const sell = quantity => query(`select ${a}.simulated_stock(${literal(JSON.stringify([{ id: made.id, slug: "teapot", price: 25, currency: "USD", quantity, preorder: false }]))}::jsonb, 5, false);`);
    const live = async () => (await call("GET", "/shop/products")).products[0];
    const opened = await read();
    assert.deepEqual([opened.values.inventory, opened.publishStatus], [3, "published"]);
    // The last units sell while the editor is open, and one more between the save's own read and write.
    sell(2);
    beforeProductWrite = () => sell(1);
    const renamed = await save(opened, { title: "Tall teapot" });
    assert.deepEqual([renamed.values.inventory, renamed.values.availability, renamed.publishStatus], [0, "out_of_stock", "draft"]);
    assert.deepEqual([(await live()).title, (await live()).availability], ["Teapot", "out_of_stock"]);
    // Ten arrive. They sell at once, and the new title still waits.
    const restocked = await save(renamed, { inventory: 10 });
    assert.deepEqual([(await live()).title, (await live()).inventory, (await live()).availability], ["Teapot", 10, "in_stock"]);
    // Five more, typed over the 10, while one sells before the save and two during it.
    sell(1);
    beforeProductWrite = () => sell(2);
    assert.equal((await save(restocked, { inventory: 15 })).values.inventory, 12);
    const queued = await save(await read(), {}, { publishStatus: "queued_to_publish" });
    sell(12);
    await call("POST", "/cms/publish", { token: admin, body: { collectionId: "products", reviewed: [{ collectionId: "products", id: made.id, modifiedAt: queued.modifiedAt }] } });
    assert.deepEqual([(await live()).title, (await live()).inventory, (await live()).availability], ["Tall teapot", 0, "out_of_stock"]);
    // Without the count it was read with, the number is the new count.
    const last = await read();
    await call("PUT", path, { token: admin, body: { expectedModifiedAt: last.modifiedAt, record: { ...last, values: { ...last.values, title: "Teapot", inventory: 3 }, publishStatus: "queued_to_publish" } } });
    await call("POST", "/cms/publish", { token: admin, body: { collectionId: "products" } });
    assert.deepEqual([(await live()).title, (await live()).inventory], ["Teapot", 3]);
  }
  assert.equal(query("select count(*) from source_private.records where collection in ('orders','customers','products');"), "0", "no shop record reaches the content store");
  assert.equal((await call("GET", records("orders"), { token: admin })).total, 1);
  assert.equal((await call("GET", records("orders"), { token: admin, site: "journal" })).total, 0);
  await call("GET", "/content/collections/orders/records", { status: 404 });

  // One request's client can't follow a nested request to another site.
  await withWorkspace({ headers: { "x-workspace": "cedar-house", "x-site": "shop" } }, true, async () => {
    const mine = getServiceClient();
    await withWorkspace({ headers: { "x-workspace": "cedar-house", "x-site": "journal" } }, true, async () => {
      assert.notEqual(getServiceClient(), mine);
      assert.equal((await mine.from("products").select("title").single()).data.title, "Teapot");
      assert.equal((await getServiceClient().from("products").select("title").single()).data.title, "Journal teapot");
    }, true);
    assert.equal((await mine.from("products").select("id").eq("id", twin.id).maybeSingle()).data, null);
    await assert.rejects(async () => { const { error } = await mine.from("products").upsert({ id: made.id }); throw new Error(error.message); }, /don’t support/);
    assert.equal((await mine.from("cms_publication").select("*")).error.code, "PT403");
    assert.equal((await mine.rpc("cms_publish_reviewed", {})).error.code, "PT403");
  }, true);

  // What is left to settle, and an unreadable shop is never "nothing" -------------
  const attempt = randomUUID();
  const inShop = (name, args) => withWorkspace({ headers: { "x-workspace": "cedar-house", "x-site": "shop" } }, true, async () => {
    const { error } = await getServiceClient().rpc(name, { p_site_key: "cedar-house/shop", p_id: attempt, p_provider: "stripe", p_amount_minor: 2500, p_currency: "usd", ...args });
    assert.equal(error, null);
  }, true);
  await inShop("finance_reserve_checkout", {
    p_key_hash: "a".repeat(64), p_request_hash: "b".repeat(64), p_principal: "guest", p_order_number: "X-1", p_discount_id: null,
    p_checkout_payload: { lowStockThreshold: 5, customer: { updateProfile: false, marketingOptIn: false }, order: {
      order_number: "X-1", customer_email: "guest@example.test", customer_name: "Guest", payment_method: "card", currency: "USD",
      total: 25, subtotal: 25, discount_total: 0, item_count: 1, items: "[]"
    } },
    p_products: [{ id: made.id, slug: "teapot", unitAmountMinor: 2500, currency: "usd", quantity: 1, preorder: false }]
  });
  const unsettled = async slug => {
    const { open, review, payable } = await unsettledPayments("cedar-house", slug);
    return [open, review, payable];
  };
  assert.deepEqual(await unsettled("shop"), [1, 0, 0]);
  assert.deepEqual(await unsettled("journal"), [0, 0, 0]);
  assert.deepEqual(await unsettled("careers"), [0, 0, 0]);
  assert.deepEqual((await call("GET", site("shop") + "/features", { token: admin })).inUse, { auth: 1, commerce: 1 });
  assert.match((await call("PATCH", site("shop") + "/features", { token: admin, body: { features: ["forms"] }, status: 409 })).message, /1 customer and 1 product/);
  query("alter function public.source_shop(text,text,text,text,text,jsonb) rename to source_shop_off;");
  assert.equal((await call("DELETE", site("shop"), { token: owner, status: 503 })).code, "payment_attempts_unavailable");
  await call("GET", "/shop/products", { status: 503 });
  assert.match((await call("GET", records("products"), { token: admin, status: 503 })).message, /006_shops\.sql/);
  await call("GET", records("custom-news"), { token: admin });
  query("alter function public.source_shop_off(text,text,text,text,text,jsonb) rename to source_shop;");
  // A template step that hasn't reached this shop stops it at once, without repeated attempts.
  query("update source_private.shops set position=position-1 where workspace='cedar-house' and site='shop';");
  const started = Date.now();
  await call("GET", records("products"), { token: admin, status: 503 });
  assert.ok(Date.now() - started < 1000, "an outdated shop must fail without retries");
  query("update source_private.shops set position=position+1 where workspace='cedar-house' and site='shop';");
  await inShop("finance_record_session", { p_reference: "cs_fixture", p_redirect_url: "https://pay.example.test/x" });

  // The website can't answer, so an administrator closes the payment. It is paid after all.
  const resolvePayment = (action, options) => call("POST", "/finance/resolve", { token: admin, body: { attemptId: attempt, action }, ...options });
  await resolvePayment("close_unpaid", { token: editor, status: 403 });
  await resolvePayment("close_unpaid", { site: "journal", status: 404 });
  assert.deepEqual(await resolvePayment("close_unpaid"), { attemptId: attempt, status: "expired" });
  assert.deepEqual(await unsettled("shop"), [0, 0, 1], "the customer's page may still take money");
  assert.equal((await resolvePayment("late_payment_handled", { status: 409 })).code, "no_late_payment");
  await inShop("finance_settle_checkout", { p_reference: "cs_fixture", p_status: "paid" });
  const paymentsToReview = async () => (await call("GET", "/finance/recovery", { token: admin })).attempts.map(({ id, status, issue, reference }) => ({ id, status, issue, reference }));
  assert.deepEqual(await paymentsToReview(), [{ id: attempt, status: "expired", issue: "late_payment", reference: "cs_fixture" }]);
  // Who and what it was for is still known after the checkout ended.
  const [review] = (await call("GET", "/finance/recovery", { token: admin })).attempts;
  assert.deepEqual((({ orderNumber, amount, currency, customerName, customerEmail, paid }) => ({ orderNumber, amount, currency, customerName, customerEmail, paid }))(review),
    { orderNumber: "X-1", amount: 25, currency: "USD", customerName: "Guest", customerEmail: "guest@example.test", paid: null });
  await call("GET", "/finance/recovery", { token: editor, status: 403 });
  assert.deepEqual(await unsettled("shop"), [0, 1, 0]);
  // A full page of older open payments can't hide it.
  query(`insert into ${a}.finance_checkout_attempts (id,site_key,provider,key_hash,request_hash,principal,amount_minor,currency,status,provider_reference,order_number,created_at,recovery_after,checkout_payload,products)
    select gen_random_uuid(),'cedar-house/shop','stripe','busy-'||n,'busy','guest',300,'usd','pending','cs_busy_'||n,'busy-'||n,now()-interval '1 hour',now()+interval '1 day','{}','[]' from generate_series(1,30) n;`);
  const busy = await call("GET", "/finance/recovery", { token: admin });
  assert.deepEqual([busy.attempts.length, busy.more, busy.attempts[0].id], [25, true, attempt]);
  assert.equal((await call("POST", "/finance/recovery", { token: admin })).review, true);
  query(`delete from ${a}.finance_checkout_attempts where request_hash='busy';`);
  await resolvePayment("late_payment_handled");
  assert.deepEqual(await paymentsToReview(), []);
  assert.deepEqual(await unsettled("shop"), [0, 0, 0]);
  assert.equal(query(`select closed_by || '|' || late_payment_handled_by from ${a}.finance_checkout_attempts where id='${attempt}';`),
    `${SAMPLE_PEOPLE.hannah.email}|${SAMPLE_PEOPLE.hannah.email}`);

  // One scheduled job settles payments in every shared shop ----------------------
  // Each website holds its own payment. Its notice to the API never arrived.
  const websites = [];
  const document = JSON.parse(query("select document from public.agency_documents where id='agency';"));
  for (const slug of ["shop", "journal"]) {
    const [key, secret] = ["cedar-house/" + slug, `fixture-payment-secret-for-${slug}-website`];
    const account = { provider: "fixture", mode: slug === "shop" ? "live" : "test", fingerprint: "fixture" };
    let payment;
    let silent = false;
    const references = ["pay_" + slug, "pay_late", "pay_short", "pay_notice", "pay_nobody", "pay_silent", "pay_next"];
    const server = createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const [signature, text] = [request.headers[paymentSignatureHeader], Buffer.concat(chunks).toString()];
      assert.ok(await verifyPaymentMessage(secret, { kind: "api", path: request.url, site: key, body: text }, signature), "each shop asks its own website");
      if (request.url === websitePaymentPaths.start) {
        const { attemptId, amountMinor, currency } = JSON.parse(text);
        payment = { attemptId, amountMinor, currency, status: "pending", reference: references.shift(), redirectUrl: "https://pay.example.test/" + slug };
      }
      const status = silent && request.url === websitePaymentPaths.retrieve ? 503 : 200;
      const reply = JSON.stringify(status === 503 ? { error: { code: "provider_unavailable" } } : request.url === websitePaymentPaths.describe
        ? { ...account, methods: ["card"], currencies: { usd: { min: 50, max: 99_999_999 } } } : { account, payment });
      response.setHeader(paymentSignatureHeader, await signPaymentMessage(secret, { kind: "reply", request: signature, status, site: key, body: reply }));
      response.statusCode = status;
      response.end(reply);
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    websites.push({ server, slug, secret, silence: (value) => { silent = value; }, pay: (reported) => { payment = { ...payment, status: "paid", redirectUrl: undefined, ...reported }; } });
    document.workspaces.find(x => x.key === "cedar-house").sites.find(x => x.slug === slug).siteUrl = `http://127.0.0.1:${server.address().port}`;
    const prefix = `WORKSPACE_CEDAR_HOUSE__SITE_${slug.toUpperCase()}_`;
    Object.assign(process.env, { [prefix + "PAYMENT_PROVIDER"]: "website", [prefix + "PAYMENT_SITE_SECRET"]: secret, CRON_SECRET: "fixture-worker-secret-of-32-characters" });
  }
  query(`update public.agency_documents set document=${literal(JSON.stringify(document))}, version=version+1 where id='agency';`);
  const recover = () => call("GET", "/cron/payments", { token: process.env.CRON_SECRET });
  try {
    // Reads the directory again, so the addresses above are in use.
    assert.ok((await recover()).sites >= 2);
    // The signed loopback adapter reports a live sale for a member and
    // a test sale for a guest at the other shop. Nothing leaves this machine.
    const policy = { permissions: ["download"], roles: [{ id: "paid", label: "Paid", permissions: ["download"] }] };
    const configure = (version, products) => call("PUT", "/cms/member-policy", {
      token: owner, body: { version, policy: { ...policy, products } }
    });
    const access = () => call("GET", "/auth/access", { token: account.token });
    await configure(0, { [made.id]: "paid" });
    const body = { ...checkout(), paymentMethod: "card" };
    assert.equal((await call("POST", "/shop/checkout", { key: randomUUID(), body, status: 401 })).code, "membership_signin_required");
    for (const { slug, pay } of websites) {
      const token = slug === "shop" ? account.token : undefined;
      const { payment } = await call("POST", "/shop/checkout", { site: slug, token, key: randomUUID(), body, status: 201, headers: { "X-Visit-Source": JSON.stringify({ ads: [], pages: ["/" + slug] }) } });
      assert.equal(payment.redirectUrl, "https://pay.example.test/" + slug);
      pay();
    }
    assert.deepEqual((await access()).roles, [], "a hold gives no membership");
    await configure(1, {});
    assert.equal((await recover()).checked, 0, "a fresh payment is left to the shopper and the notice");
    for (const shop of [a, b]) query(`update ${shop}.finance_checkout_attempts set created_at = now() - interval '10 minutes' where status = 'pending';`);
    // Two runs at once, as when one takes longer than a minute, check each payment once.
    const runs = await Promise.all([recover(), recover()]);
    const sum = (count) => runs.reduce((total, run) => total + run[count], 0);
    assert.deepEqual([sum("checked"), sum("paid"), runs.flatMap(({ review }) => review)], [2, 2, []]);
    assert.deepEqual((await access()).roles, ["paid"], "recovered payment honors the role at reservation");
    for (const [shop, reference] of [[a, "pay_shop"], [b, "pay_journal"]]) {
      assert.equal(query(`select o.payment_status || '|' || t.provider_reference || '|' || o.visit_source from ${shop}.orders o join ${shop}.finance_checkout_attempts t on t.id = o.payment_attempt_id;`), `paid|${reference}|{"ads":[],"pages":["/${reference.slice(4)}"]}`);
    }
    assert.equal((await recover()).checked, 0);

    // Staff run an order that checkout made without a billing address --------
    const [placed] = (await call("GET", records("orders"), { token: admin })).records.filter(row => row.values.paymentAttemptId);
    assert.equal(query(`select concat_ws(',', billing_name, billing_address, billing_city, billing_postal_code, billing_country) = '' and billing_name is null from ${a}.orders where id='${placed.id}';`), "t");
    const orderPath = `${records("orders")}/${placed.id}`;
    const change = async (values, status = 200) => {
      const current = await call("GET", orderPath, { token: admin });
      return call("PUT", orderPath, { token: admin, status, body: {
        expectedModifiedAt: current.modifiedAt, record: { ...current, values: { ...current.values, ...values } }
      } });
    };
    const stored = () => query(`select to_jsonb(o) - array['status','notes','tracking_number','updated_at'] from ${a}.orders o where id='${placed.id}';`);
    const facts = stored();
    await change({});
    await change({ status: "fulfilled" });
    await change({ trackingNumber: "TRACK-1" });
    await change({ notes: "Left at reception" });
    const shipped = await change({ status: "shipped" });
    assert.deepEqual([shipped.values.status, shipped.values.trackingNumber, shipped.values.notes], ["shipped", "TRACK-1", "Left at reception"]);
    assert.equal(stored(), facts, "fulfilment wrote nothing else, not even over NULL");
    // The database still refuses, for staff and for the site's own writes.
    await change({ customerName: "Someone else" }, 409);
    await change({ paymentStatus: "awaiting" }, 403);
    await change({ status: "paid" }, 400);
    for (const patch of [{ total: 1 }, { subtotal: 1 }, { customerEmail: "other@example.test" }, { customerName: "Someone else" },
      { billingName: "Someone else" }, { paymentStatus: "awaiting" }, { status: "paid" }]) {
      await withWorkspace({ headers: { "x-workspace": "cedar-house", "x-site": "shop" } }, true, () =>
        assert.rejects(updateSystemRecord("orders", placed.id, patch), { code: "conflict" }, JSON.stringify(patch)), true);
    }
    assert.equal(stored(), facts);

    // Closed by hand while the customer's page is still open, then paid. This notice is lost too. The item
    // is still there, so it becomes the order it was meant to be, even though the site is archived by now.
    const { payment } = await call("POST", "/shop/checkout", { key: randomUUID(), body: { ...checkout(), paymentMethod: "card" }, status: 201 });
    const decide = action => call("POST", "/finance/resolve", { token: admin, body: { attemptId: payment.attemptId, action } });
    const units = () => Number(query(`select inventory from ${a}.products where id='${made.id}';`));
    const held = units();
    await decide("close_unpaid");
    assert.equal(units(), held + 1);
    await call("DELETE", site("shop"), { token: owner });
    websites[0].pay();
    const late = await recover();
    assert.deepEqual([late.checked, late.paid, late.review], [1, 1, []]);
    await call("POST", site("shop") + "/restore", { token: owner });
    assert.equal(units(), held);
    assert.equal(query(`select shipping_address || '|' || payment_status from ${a}.orders where payment_attempt_id='${payment.attemptId}';`), "1 Road|paid");
    assert.equal((await recover()).checked, 0);

    // The website reports another amount. The order isn't paid, and the list shows what arrived.
    const short = await call("POST", "/shop/checkout", { key: randomUUID(), body: { ...checkout(), paymentMethod: "card" }, status: 201 });
    websites[0].pay({ amountMinor: 1000 });
    query(`update ${a}.finance_checkout_attempts set created_at = now() - interval '10 minutes' where status = 'pending';`);
    assert.equal((await recover()).paid, 0);
    // The same facts are there while it is open and after somebody closed it.
    for (const status of ["pending", "expired"]) {
      const [{ id, issue, amount, currency, paid, customerEmail, items, ...rest }] = (await call("GET", "/finance/recovery", { token: admin })).attempts;
      assert.deepEqual({ id, issue, amount, currency, paid, customerEmail, items, status: rest.status }, {
        id: short.payment.attemptId, issue: "mismatch", amount: 25, currency: "USD", paid: { amount: 10, currency: "USD" },
        customerEmail: shopper.email, items: [{ name: "Teapot", quantity: 1 }], status
      });
      await call("POST", "/finance/resolve", { token: admin,
        body: { attemptId: id, action: status === "pending" ? "close_unpaid" : "late_payment_handled" } });
    }
    assert.deepEqual(await paymentsToReview(), []);
    assert.equal(query(`select unpaid_order is null from ${a}.finance_checkout_attempts where id='${short.payment.attemptId}';`), "t",
      "the customer's details go once it is handled");

    query(`update ${a}.products set inventory=5 where id='${made.id}';`);
    // Archived while a customer is paying. The website's notice still makes it an order.
    const settings = await call("GET", site("shop") + "/features", { token: admin });
    const startPayment = () => call("POST", "/shop/checkout", { key: randomUUID(), body: { ...checkout(), paymentMethod: "card" }, status: 201 });
    const attemptOf = ({ payment: { attemptId } }) => query(`select status || '|' || (unpaid_order is null) from ${a}.finance_checkout_attempts where id='${attemptId}';`);
    const paying = await startPayment();
    await call("DELETE", site("shop"), { token: owner });
    for (const [method, path, body] of [["GET", "/shop/products"], ["POST", "/shop/checkout", { ...checkout(), paymentMethod: "card" }], ["GET", "/site/revision"]]) {
      assert.equal((await call(method, path, { body, key: randomUUID(), status: 404 })).code, "site_not_found");
    }
    websites[0].pay();
    const notify = async (signedWith, status) => {
      const body = { attemptId: paying.payment.attemptId, reference: "pay_notice" };
      const signature = await signPaymentMessage(signedWith, { kind: "website", path: paymentNoticePath, site: "cedar-house/shop", body: JSON.stringify(body) });
      return call("POST", paymentNoticePath.replace("/api", ""), { body, headers: { [paymentSignatureHeader]: signature }, status });
    };
    assert.equal((await notify(websites[1].secret, 401)).code, "invalid_signature");
    assert.equal(attemptOf(paying), "pending|true");
    await notify(websites[0].secret, 200);
    assert.equal(attemptOf(paying), "paid|true");
    await call("POST", site("shop") + "/restore", { token: owner });
    assert.deepEqual(await call("GET", site("shop") + "/features", { token: admin }), settings);
    const orderNumber = query(`select order_number from ${a}.orders where payment_attempt_id='${paying.payment.attemptId}';`);
    assert.equal((await call("GET", `${records("orders")}?search=${orderNumber}`, { token: admin })).total, 1);

    // Nobody paid this one. The scheduled check ends it on the archived site, and later clears the customer's details.
    const leaving = await startPayment();
    await call("DELETE", site("shop"), { token: owner });
    websites[0].pay({ status: "expired" });
    query(`update ${a}.finance_checkout_attempts set created_at = now() - interval '10 minutes' where status = 'pending';`);
    const quiet = await recover();
    assert.deepEqual([quiet.checked, quiet.expired, quiet.review], [1, 1, []]);
    assert.equal(attemptOf(leaving), "expired|false");
    query(`update ${a}.finance_checkout_attempts set updated_at = now() - interval '31 days' where status = 'expired';`);
    await recover();
    assert.equal(attemptOf(leaving), "expired|true");
    await call("POST", site("shop") + "/restore", { token: owner });

    // The last one is held for whoever starts paying first. Their provider never says anything, as PayFast
    // does for an abandoned payment, and the site is archived meanwhile. The time limit frees it all the same.
    const stock = () => query(`select inventory::int || '|' || (published_data->>'inventory') from ${a}.products where id='${made.id}';`);
    query(`update ${a}.products set inventory=1, published_data=published_data||'{"inventory":1}' where id='${made.id}';`);
    const silent = await startPayment();
    const refused = await call("POST", "/shop/checkout", { key: randomUUID(), status: 400,
      body: { ...checkout(), customer: { email: "second@example.test", name: "Second" }, paymentMethod: "card" } });
    assert.deepEqual([refused.message, stock()], ['"Teapot" is out of stock.', "0|0"]);
    websites[0].silence(true);
    await call("DELETE", site("shop"), { token: owner });
    const wait = minutes => query(`update ${a}.finance_checkout_attempts set created_at = created_at - interval '${minutes} minutes', recovery_after = recovery_after - interval '${minutes} minutes' where id='${silent.payment.attemptId}';`);
    wait(34);
    const early = await recover();
    assert.deepEqual([early.checked, early.unavailable, stock()], [1, 1, "0|0"]);
    wait(1);
    const over = await recover();
    assert.deepEqual([over.checked, over.expired, over.review, stock()], [1, 1, [], "1|1"]);
    assert.equal(query(`select closed_by from ${a}.finance_checkout_attempts where id='${silent.payment.attemptId}';`), "time limit");
    await call("POST", site("shop") + "/restore", { token: owner });
    // The next shopper gets it. The first one pays after all, which makes no order and is left to a person.
    websites[0].silence(false);
    const next = await startPayment();
    websites[0].pay({ attemptId: silent.payment.attemptId, reference: "pay_silent" });
    const after = await recover();
    assert.deepEqual([after.checked, after.paid, after.review], [1, 0, ["cedar-house/shop"]]);
    assert.equal(stock(), "0|0");
    assert.deepEqual(await paymentsToReview().then(rows => rows.map(({ id, issue }) => [id, issue])),
      [[silent.payment.attemptId, "late_payment"], [query(`select id from ${a}.finance_checkout_attempts where status='pending';`), null]]);
    assert.equal(query(`select count(*) from ${a}.orders where payment_attempt_id='${silent.payment.attemptId}';`), "0");
    // Staff keep the sale. That waits for stock, and makes one order however often they ask.
    const createOrder = status => call("POST", "/finance/resolve", { token: admin, status, body: { attemptId: silent.payment.attemptId, action: "create_order" } });
    assert.equal((await call("GET", "/finance/recovery", { token: admin })).attempts[0].canCreateOrder, true);
    assert.equal((await createOrder(409)).code, "not_enough_stock");
    query(`update ${a}.products set inventory=1 where id='${made.id}';`);
    for (let press = 0; press < 2; press++) assert.deepEqual(await createOrder(), { attemptId: silent.payment.attemptId, status: "paid" });
    assert.equal(query(`select count(*) || '|' || min(shipping_address) from ${a}.orders where payment_attempt_id='${silent.payment.attemptId}';`), "1|1 Road");
    assert.equal(stock(), "0|0");
    assert.equal((await paymentsToReview()).length, 1);
    websites[0].pay({ attemptId: next.payment.attemptId, reference: "pay_next", status: "expired" });
    query(`update ${a}.finance_checkout_attempts set created_at = now() - interval '10 minutes' where status = 'pending';`);
    assert.equal((await recover()).expired, 1);
  } finally {
    for (const { server } of websites) server.close();
  }

  // Copy, archive and restore ---------------------------------------------------
  await call("POST", site("shop") + "/duplicate", { token: owner, body: { name: "Second shop", slug: "second" } });
  assert.deepEqual((await call("GET", site("second") + "/features", { token: owner })).features.toSorted(), features);
  assert.notEqual(schemaOf("second"), a);
  assert.equal((await call("GET", records("products"), { token: owner, site: "second" })).total, 0);
  assert.equal((await call("GET", records("customers"), { token: owner, site: "second" })).total, 0);

  // A copy without a shop is still a site, with those features off.
  query("alter function public.source_shop_install(text,text,text,text) rename to source_shop_install_off;");
  await call("POST", site("shop") + "/duplicate", { token: owner, body: { name: "Third shop", slug: "third" } });
  assert.deepEqual((await call("GET", site("third") + "/features", { token: owner })).features, ["forms"]);
  query("alter function public.source_shop_install_off(text,text,text,text) rename to source_shop_install;");

  const kept = contents(a);
  await call("DELETE", site("shop"), { token: owner });
  await call("GET", "/shop/products", { status: 404 });
  await call("POST", site("shop") + "/restore", { token: owner });
  assert.equal(contents(a), kept, "archiving and restoring keeps every shop record");
  assert.equal((await call("GET", "/shop/products")).products[0].title, "Teapot");
  await call("GET", `/shop/orders/${order.orderNumber}`, { token: account.token });

  // Deleting a person's details ---------------------------------------------------
  // The forms suite ends with an installation without 005. This one has forms again.
  query("alter function public.source_forms_off(text,text,text,text,text,jsonb) rename to source_forms; alter function public.source_form_submit_off(text,text,jsonb) rename to source_form_submit;");
  const contact = (email, name = "Ada") => call("POST", "/forms/submit", { body: { form: "contact", name, email, message: "Ask ada@example.test" }, key: randomUUID(), status: 201 });
  await contact(shopper.email);
  await contact("someone@example.test", "Someone");
  const details = (body, options) => call("POST", "/cms/people/details", { token: admin, body, ...options });
  const erase = (body, options) => call("POST", "/cms/people/details/delete", { token: admin, body, ...options });
  await details({ email: shopper.email }, { token: editor, status: 403 });
  assert.equal((await details({ email: shopper.email }, { site: "journal" })).profile, null, "the other shop never had this account");
  // The payments above left ended checkouts of hers. Here one ended unpaid, and another has money that somebody still has to look at.
  query(`update ${a}.finance_checkout_attempts set unpaid_order=null where status in ('failed','expired');`);
  const unpaid = (issue) => query(`update ${a}.finance_checkout_attempts set recovery_issue=${issue}, unpaid_order='{"customer_name":"Ada","customer_email":"ADA@example.test","items":"[]"}'
    where id=(select id from ${a}.finance_checkout_attempts where status in ('failed','expired') and unpaid_order is null and recovery_issue is null order by id limit 1);`);
  unpaid("null"); unpaid("'late_payment'");
  const seen = await details({ email: "ADA@example.test" });
  assert.deepEqual([seen.name, Boolean(seen.accountId), seen.signInOnly, seen.submissions.map(({ form }) => form), seen.mentions.map(({ form, from }) => [form, from]), seen.checkouts, seen.payments],
    ["Ada", true, true, ["Contact"], [["Contact", "Someone"]], 1, 1]);
  assert.ok(seen.profile.includes("Email") && seen.orders > 0);
  const orderRows = () => query(`select md5(string_agg((to_jsonb(o) - 'shop_customer_id' - 'updated_at' - 'visit_source')::text,'' order by id)) from ${a}.orders o;`);
  const ordersBefore = orderRows();
  // Each order remembers what brought the buyer, and so does a payment that isn't settled yet.
  query(`alter table ${a}.orders disable trigger finance_guard_paid_order_update; update ${a}.orders set visit_source='{"pages":["/"]}'; alter table ${a}.orders enable trigger finance_guard_paid_order_update;`);
  assert.equal((await details({ email: shopper.email })).broughtBy, true);
  const waiting = query(`update ${a}.finance_checkout_attempts set checkout_payload='{"order":{"customer_email":"ADA@example.test ","total":1,"visit_source":"private"}}'
    where id=(select id from ${a}.finance_checkout_attempts where status='paid' order by id limit 1) returning id;`).split("\n")[0];
  await contact(shopper.email);
  await erase({ email: shopper.email, revision: seen.revision }, { token: editor, status: 403 });
  assert.equal((await erase({ email: shopper.email, revision: seen.revision }, { status: 409 })).code, "conflict");
  // Without the database update nothing goes, and the message says why.
  query("alter function public.source_delete_person(text,text,text,text,jsonb) rename to source_delete_person_off;");
  const latest = await details({ email: shopper.email });
  assert.equal((await erase({ email: shopper.email, revision: latest.revision }, { status: 503 })).code, "people_not_installed");
  query("alter function public.source_delete_person_off(text,text,text,text,jsonb) rename to source_delete_person;");
  assert.equal((await details({ email: shopper.email })).revision, latest.revision);
  await erase({ email: shopper.email, revision: latest.revision });
  const after = await details({ email: shopper.email });
  assert.deepEqual([after.name, after.accountId, after.profile, after.submissions, after.orders, after.mentions.length, after.checkouts, after.payments, after.broughtBy], ["", null, null, [], seen.orders, 1, 0, 1, false]);
  // Somebody handles that payment, and its details go too.
  query(`update ${a}.finance_checkout_attempts set recovery_issue=null, unpaid_order=null where recovery_issue='late_payment' and unpaid_order->>'customer_email'='ADA@example.test';`);
  assert.equal(orderRows(), ordersBefore, "orders only lose the link to the profile and what brought her");
  assert.equal(query(`select count(*) from ${a}.orders where (visit_source is null) <> (lower(btrim(customer_email))='${shopper.email}');`), "0");
  assert.equal(query(`select checkout_payload from ${a}.finance_checkout_attempts where id='${waiting}';`), '{"order": {"total": 1, "customer_email": "ADA@example.test "}}');
  query(`update ${a}.finance_checkout_attempts set checkout_payload='{}' where id='${waiting}';`);
  assert.equal(query(`select count(*) from ${a}.shop_saved_carts;`), "0");
  await call("GET", "/shop/orders", { token: account.token, status: 401 });
  const again = await call("POST", "/auth/sign-up", { body: shopper });
  assert.deepEqual((await call("GET", "/shop/orders", { token: again.token })).orders, [], "a new account doesn't get the earlier orders");

  // An empty shop turns off through the API, and stays installed.
  await call("PATCH", site("second") + "/features", { token: admin, body: { features: ["forms"] } });
  await call("GET", "/shop/products", { site: "second", status: 404 });
  assert.notEqual(schemaOf("second"), "");

  // A person has to look first: neither the site nor its workspace goes before that.
  const payments = sql => query(`update ${a}.finance_checkout_attempts set ${sql} where id='${attempt}';`);
  const unhandled = "status='expired', recovery_issue='late_payment', late_payment_handled_by=null, late_payment_handled_at=null";
  const refusedDeletion = (path, code) => call("DELETE", path, { token: owner, status: 409 }).then(refusal => {
    assert.equal(refusal.code, code);
    return refusal.message;
  });
  const wholeWorkspace = "/cms/agency/workspaces/cedar-house";
  payments(unhandled);
  assert.match(await refusedDeletion(site("shop"), "payments_unsettled"), /^Money arrived for 1 checkout /);
  await resolvePayment("late_payment_handled");

  // The workspace also waits for a minute after each shop closed, and for its open payments.
  await call("DELETE", site("shop"), { token: owner });
  assert.match(await refusedDeletion(wholeWorkspace, "shop_active"), /^Archive .+ first\. Then wait a minute/);
  await call("DELETE", site("journal"), { token: owner });
  await refusedDeletion(wholeWorkspace, "shop_closing");
  closedEarlier();
  payments("status='pending'");
  assert.match(await refusedDeletion(wholeWorkspace, "payments_unsettled"), /^1 payment is still open on .+\. Wait for it to finish\.$/);
  payments("status='expired', payable_until=now()+interval '30 minutes'");
  assert.match(await refusedDeletion(wholeWorkspace, "payments_unsettled"), /payment page may still be open\. Wait up to 30 minutes/);
  payments("payable_until=null, " + unhandled);
  assert.match(await refusedDeletion(wholeWorkspace, "payments_unsettled"), /^Money arrived for 1 checkout .* restore it first\.$/);
  await call("POST", site("shop") + "/restore", { token: owner });
  await resolvePayment("late_payment_handled");
  await call("DELETE", site("shop"), { token: owner });
  closedEarlier();
  await call("DELETE", wholeWorkspace, { token: owner });
  console.log("Passed HTTP → API → SQL for two shops: install, publish, checkout, isolation, payments through each website, recovery, late payments, copy, archive, restore and deletion");
} finally {
  server.close();
}
