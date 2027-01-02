import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { CmsCollection, CmsRecord, PublishStatus } from "../../domains/cms-schema/index.js";
import { collectionRegistry, linkUses, liveAddresses, shownStatus } from "../../domains/cms-schema/index.js";
import { MemoryDataStore } from "./memory-store.js";
import { parsePageLinks } from "./page-routes.js";
import { liveRedirects } from "./redirects.js";
import { setDataStoreForTests } from "./resolve-store.js";
import {
  createRecord, createSystemRecord, deleteRecord, getRecord, listCollections, listPublishedRecords, listRecords, publishQueued, reviewUnpublish, saveRecord, setPublishStatus
} from "./service.js";

const registry = (id: string) => collectionRegistry.find((collection) => collection.id === id)!;

function fixture(t: TestContext) {
  const original = { ...process.env };
  for (const key of ["PUBLISH_VERIFY_ORIGIN", "VERCEL_DEPLOY_HOOK_URL", "VERCEL_PROJECT_ID"]) delete process.env[key];
  setDataStoreForTests(new MemoryDataStore());
  t.after(() => {
    process.env = original;
    setDataStoreForTests(undefined);
  });
}

async function live(collectionId: string, values: CmsRecord["values"]) {
  const { id } = await createRecord(collectionId, values);
  await setPublishStatus(collectionId, [id], "queued_to_publish");
  await publishQueued(collectionId);
  return id;
}
const cover = "https://images.example.org/cover.webp";
const category = (slug: string) => live("article-categories", { name: slug, slug });
const status = async (collectionId: string, id: string) => (await getRecord(collectionId, id)).publishStatus;
const online = async (collectionId: string) => (await listPublishedRecords(collectionId, {})).records.map(({ values }) => values.slug ?? values.pagePath).sort();
const queued = async (collectionId: string) => (await listCollections()).find(({ id }) => id === collectionId)!.queuedCount;
const rules = async () => (await listRecords("redirect-rules", {})).records;

test("one publish takes off everything that waits, also when nothing else does", async t => {
  fixture(t);
  const ids = [await category("one"), await category("two"), await category("three")];
  const updated = await setPublishStatus("article-categories", ids.slice(0, 2), "not_published");
  assert.deepEqual(updated.map(({ publishStatus }) => publishStatus), ["queued_to_unpublish", "queued_to_unpublish"]);
  assert.equal(await queued("article-categories"), 2);
  assert.deepEqual(await online("article-categories"), ["one", "three", "two"]);
  assert.deepEqual(await publishQueued(), { published: 2 });
  assert.deepEqual(await online("article-categories"), ["three"]);
  assert.deepEqual([await status("article-categories", ids[0]), await queued("article-categories")], ["not_published", 0]);
});

test("an unpublish can be cancelled, edited while it waits, or overtaken by a publish", async t => {
  fixture(t);
  const id = await category("one");
  await setPublishStatus("article-categories", [id], "not_published");
  await setPublishStatus("article-categories", [id], "draft");
  assert.equal(await status("article-categories", id), "published");
  await setPublishStatus("article-categories", [id], "not_published");
  const waiting = await getRecord("article-categories", id);
  const edited = await saveRecord("article-categories", id, { ...waiting, values: { ...waiting.values, name: "Edited" } });
  assert.equal(edited.publishStatus, "queued_to_unpublish");
  await setPublishStatus("article-categories", [id], "queued_to_publish");
  await publishQueued();
  assert.deepEqual([await status("article-categories", id), (await getRecord("article-categories", id)).liveValues?.name], ["published", "Edited"]);
  // Something that was never live has nothing to wait for.
  const draft = await createRecord("article-categories", { name: "New", slug: "new" });
  await setPublishStatus("article-categories", [draft.id], "draft");
  assert.equal((await saveRecord("article-categories", draft.id, { ...draft, publishStatus: "not_published" })).publishStatus, "not_published");
});

test("the chosen redirect starts with the publish that takes the page off and ends with the one that brings it back", async t => {
  fixture(t);
  const id = await category("one");
  await setPublishStatus("article-categories", [id], "not_published", { targetUrl: "/blog", statusCode: "302" });
  assert.deepEqual(await liveRedirects(), [], "the page is still there");
  await publishQueued();
  assert.deepEqual(await liveRedirects(), [{ sourcePath: "blog/category/one", targetUrl: "/blog", statusCode: 302, permanent: false }]);
  const [rule] = await rules();
  await assert.rejects(saveRecord("redirect-rules", rule.id, { ...rule, values: { ...rule.values, sourcePath: "/other" } }), { code: "validation" });
  await saveRecord("redirect-rules", rule.id, { ...rule, values: { ...rule.values, targetUrl: "/faq" } });
  assert.equal((await liveRedirects())[0].targetUrl, "/faq");

  await setPublishStatus("article-categories", [id], "queued_to_publish");
  assert.equal((await liveRedirects()).length, 1, "until it is back");
  await publishQueued();
  assert.deepEqual([await liveRedirects(), await rules()], [[], []]);
});

test("a new choice replaces the last one, and a cancelled one is never served", async t => {
  fixture(t);
  const id = await category("one");
  await setPublishStatus("article-categories", [id], "not_published", { targetUrl: "/blog", statusCode: "301" });
  await setPublishStatus("article-categories", [id], "draft");
  assert.deepEqual(await liveRedirects(), []);
  await setPublishStatus("article-categories", [id], "not_published", { targetUrl: "/faq", statusCode: "302" });
  assert.deepEqual((await rules()).map(({ values }) => [values.targetUrl, values.statusCode]), [["/faq", "302"]]);
  await setPublishStatus("article-categories", [id], "not_published");
  assert.deepEqual(await rules(), []);
  // Left behind by a cancelled choice, a rule goes with the next publish.
  await setPublishStatus("article-categories", [id], "not_published", { targetUrl: "/blog", statusCode: "301" });
  await setPublishStatus("article-categories", [id], "draft");
  const other = await createRecord("article-categories", { name: "Two", slug: "two" });
  await setPublishStatus("article-categories", [other.id], "queued_to_publish");
  await publishQueued();
  assert.deepEqual(await rules(), []);
});

test("a redirect to a page that leaves too, over another rule, or for an item without a page is refused", async t => {
  fixture(t);
  const ids = [await category("one"), await category("two")];
  const go = (targetUrl: string) => setPublishStatus("article-categories", ids, "not_published", { targetUrl, statusCode: "301" });
  await assert.rejects(go("/blog/category/two/"), /comes off the website too/);
  for (const bad of ["", "blog", "//evil.example", "javascript:alert(1)"]) await assert.rejects(go(bad), { code: "validation" });
  await createRecord("redirect-rules", { sourcePath: "/blog/category/one", targetUrl: "/elsewhere" });
  await assert.rejects(go("/blog"), /already has a redirect/);
  assert.deepEqual(await Promise.all(ids.map((id) => status("article-categories", id))), ["published", "published"], "nothing was half done");
  const faq = await live("faqs", { question: "Why?", answer: "Because.", topic: "general" });
  await assert.rejects(setPublishStatus("faqs", [faq], "not_published", { targetUrl: "/faq", statusCode: "301" }), /address of this page isn’t known/);
  assert.equal((await rules()).length, 1);
});

test("an address with accents is one page, however a link or a redirect writes it", async t => {
  fixture(t);
  const [cafe, bar] = [await category("café"), await category("bar")];
  await createRecord("redirect-rules", { sourcePath: "/old", targetUrl: "/blog/category/caf%C3%A9" });
  await live("faqs", { question: "Where?", answer: '<p>See <a href="/fr/blog/category/caf%c3%a9/">this</a> or /blog/category/café.</p>', topic: "general" });
  const review = await reviewUnpublish("article-categories", [cafe], () => true, { targetUrl: "/blog/category/bar", statusCode: "302" });
  assert.deepEqual([review.targetFound, review.items[0].path, review.items[0].links.map(({ title }) => title).sort()], [true, "/blog/category/café", ["/old", "Where?"]]);
  await assert.rejects(setPublishStatus("article-categories", [cafe], "not_published", { targetUrl: "/old", statusCode: "302" }), /redirects back/);
  await assert.rejects(setPublishStatus("article-categories", [cafe], "not_published", { targetUrl: "/blog/category/caf%C3%A9", statusCode: "302" }), /comes off the website too/);
  assert.equal((await reviewUnpublish("article-categories", [bar], () => true, { targetUrl: "/blog/category/caf%C3%A9/", statusCode: "302" })).targetFound, true);
  await setPublishStatus("article-categories", [cafe], "not_published", { targetUrl: "/blog/category/bar", statusCode: "302" });
  await publishQueued();
  assert.deepEqual((await liveRedirects()).find(({ sourcePath }) => sourcePath !== "old"), { sourcePath: "blog/category/café", targetUrl: "/blog/category/bar", statusCode: 302, permanent: false });
});

test("an article's earlier addresses go where its visitors go", async t => {
  fixture(t);
  await live("authors", { name: "Ada", slug: "ada", role: "Writer", bio: "Writes." });
  await category("news");
  const id = await live("articles", { title: "First", slug: "first", author: "ada", category: "news", body: "Words", excerpt: "Words", coverImage: cover, publishedAt: "2026-12-01T00:00:00.000Z" });
  const current = await getRecord("articles", id);
  await saveRecord("articles", id, { ...current, values: { ...current.values, slug: "second", previousSlugs: JSON.stringify(["first"]) } });
  await setPublishStatus("articles", [id], "queued_to_publish");
  await publishQueued();
  await setPublishStatus("articles", [id], "not_published", { targetUrl: "/blog", statusCode: "302" });
  await publishQueued();
  assert.deepEqual((await liveRedirects()).map(({ sourcePath, statusCode }) => [sourcePath, statusCode]).sort(), [["blog/first", 302], ["blog/second", 302]]);
});

test("a page from the website's code comes off and returns through its settings", async t => {
  fixture(t);
  const { id } = await createSystemRecord("page-settings", { pageName: "About", pagePath: "/about" });
  const shown = async () => shownStatus("page-settings", await getRecord("page-settings", id));
  const offline = async () => (await listPublishedRecords("page-settings", {})).records.map(({ values }) => values.offline);
  assert.equal(await shown(), "published", "the page is online with the website's defaults");
  await setPublishStatus("page-settings", [id], "not_published", { targetUrl: "/", statusCode: "302" });
  assert.equal(await shown(), "queued_to_unpublish");
  assert.deepEqual([await liveRedirects(), await offline()], [[], []]);
  // Its other settings can still be changed meanwhile, and saving them as a draft keeps the page.
  await publishQueued();
  assert.deepEqual([await shown(), await offline()], ["not_published", [true]]);
  assert.deepEqual((await liveRedirects()).map(({ sourcePath }) => sourcePath), ["about"]);
  const edited = await getRecord("page-settings", id);
  await saveRecord("page-settings", id, { ...edited, values: { ...edited.values, metaTitle: "New", offline: false } });
  assert.equal((await getRecord("page-settings", id)).values.offline, true, "only this action brings it back");
  await setPublishStatus("page-settings", [id], "queued_to_publish");
  assert.equal(await shown(), "queued_to_publish");
  await publishQueued();
  assert.deepEqual([await shown(), await offline(), await liveRedirects(), await rules()], ["published", [false], [], []]);

  await setPublishStatus("page-settings", [id], "not_published");
  await setPublishStatus("page-settings", [id], "draft");
  assert.deepEqual([await shown(), await offline()], ["published", [false]]);
  const old = await getRecord("page-settings", id);
  assert.equal(shownStatus("page-settings", await saveRecord("page-settings", id, { ...old, publishStatus: "not_published" })), "queued_to_unpublish");
  const home = await createSystemRecord("page-settings", { pageName: "Home", pagePath: "/" });
  await assert.rejects(setPublishStatus("page-settings", [home.id], "not_published"), /home page/);
});

test("the review names what links to a page, in any field or language, and leaves the rest out", async t => {
  fixture(t);
  await live("authors", { name: "Ada", slug: "ada", role: "Writer", bio: "Writes." });
  const news = await category("news");
  const write = (title: string, slug: string, body: string, extra = {}) =>
    live("articles", { title, slug, body, author: "ada", category: "news", excerpt: "x", coverImage: cover, publishedAt: "2026-12-01T00:00:00.000Z", ...extra });
  const target = await write("Target", "target", "See [me](/blog/target).");
  await write("Linking", "linking", "Read [this](/blog/target?x=1#top) and [that](https://elsewhere.example/blog/target).");
  await write("Translated", "translated", "Nothing", { translations: JSON.stringify({ fr: { body: "Voir [ceci](/fr/blog/target)." } }) });
  await write("Longer", "longer", "Not [this](/blog/target-two) or [that](https://elsewhere.example/blog/target).");
  await createRecord("redirect-rules", { sourcePath: "/old", targetUrl: "/blog/target" });
  await createRecord("articles", { title: "Off", slug: "off", body: "[x](/blog/target)" });

  const review = await reviewUnpublish("articles", [target], () => true);
  assert.equal(review.pagesChecked, false);
  const [item] = review.items;
  assert.deepEqual([item.title, item.path], ["Target", "/blog/target"]);
  assert.deepEqual(item.links.map(({ title, fields }) => [title, fields]).sort(), [["/old", ["Target URL"]], ["Linking", ["Body"]], ["Translated", ["Translations"]]]);
  assert.deepEqual((await reviewUnpublish("articles", [target], (id) => id !== "redirect-rules")).items[0].links.length, 2);
  // By name too, for what other items show rather than link to.
  const [topic] = (await reviewUnpublish("article-categories", [news], () => true)).items;
  assert.equal(topic.links.length, 4);
  assert.deepEqual(topic.links[0].fields, ["Category"]);
  await assert.rejects(reviewUnpublish("articles", ["missing"], () => true), { code: "not_found" });
});

test("a site's own collection has pages where its website says", () => {
  const rooms = { ...registry("article-categories"), id: "custom-rooms", fields: [{ key: "slug", label: "Slug", type: "slug" }] } as CmsCollection;
  const row = { id: "a", values: { slug: "attic" }, liveValues: { slug: "attic" } } as unknown as CmsRecord;
  assert.deepEqual([liveAddresses(rooms, row), liveAddresses(rooms, row, "/rooms/")], [[], ["/rooms/attic"]]);
  const faq = { id: "f", publishStatus: "published", values: { question: "Q", answer: "[a](/rooms/attic)" }, liveValues: null } as unknown as CmsRecord;
  assert.equal(linkUses(rooms, [row], [{ collection: registry("faqs"), records: [faq] }], undefined, "/rooms/").get("a")!.length, 1);
  const manifest = {
    version: 1, source: "api", site: "default/main", detailRoutes: { "custom-rooms": "/rooms/", bad: "https://x" },
    routes: [{ path: "/faq", title: "FAQ", linkedFrom: [{ path: "/", title: "Home" }, { path: "//x", title: "Bad" }], linkCount: 12, inMenu: true }, { path: "/about" }]
  };
  const parsed = parsePageLinks(manifest, "default/main");
  assert.deepEqual([...parsed.prefixes], [["custom-rooms", "/rooms/"]]);
  assert.deepEqual([...parsed.links.values()], [{ title: "FAQ", pages: [{ path: "/", title: "Home" }], pageCount: 12, menu: true }, { title: "", pages: [], pageCount: 0, menu: false }]);
  for (const wrong of [{ site: "other/main" }, { source: "mock" }, { detailRoutes: undefined }]) {
    assert.throws(() => parsePageLinks({ ...manifest, ...wrong }, "default/main"), { code: "unavailable" });
  }
});

test("queueing a page that is off brings it back, and its settings can't be deleted meanwhile", async t => {
  fixture(t);
  const { id } = await createSystemRecord("page-settings", { pageName: "About", pagePath: "/about" });
  await setPublishStatus("page-settings", [id], "not_published");
  await assert.rejects(deleteRecord("page-settings", id), /Publish it again/);
  await publishQueued();
  const off = await getRecord("page-settings", id);
  const queued = await saveRecord("page-settings", id, { ...off, values: { ...off.values, metaTitle: "Back" }, publishStatus: "queued_to_publish" });
  assert.deepEqual([shownStatus("page-settings", queued), queued.values.offline], ["queued_to_publish", false]);
  assert.equal((await saveRecord("page-settings", id, queued)).values.offline, false);
  await publishQueued();
  await setPublishStatus("page-settings", [id], "not_published");
  // An autosave sends back the status it was given.
  const leaving = await getRecord("page-settings", id);
  assert.equal(shownStatus("page-settings", await saveRecord("page-settings", id, leaving)), "queued_to_unpublish");
  assert.equal(shownStatus("page-settings", await saveRecord("page-settings", id, { ...leaving, publishStatus: "draft" })), "queued_to_unpublish");
  await setPublishStatus("page-settings", [id], "draft");
  await deleteRecord("page-settings", id);
});

test("the review suggests where visitors go and says when nothing is known there", async t => {
  fixture(t);
  const pages = await Promise.all([["Home", "/"], ["Journal", "/blog"], ["FAQ", "/faq"]].map(([pageName, pagePath]) => createSystemRecord("page-settings", { pageName, pagePath })));
  const [news, tips] = [await category("news"), await category("tips")];
  const review = (redirect?: string) => reviewUnpublish("article-categories", [news], () => true, redirect === undefined ? null : { targetUrl: redirect, statusCode: "302" });
  assert.deepEqual([(await review()).redirectTo, (await review()).targetFound], ["/blog", undefined]);
  const journal = await reviewUnpublish("page-settings", [pages[1].id], () => true);
  await setPublishStatus("article-categories", [tips], "not_published", { targetUrl: "/faq", statusCode: "301" });
  assert.deepEqual((await reviewUnpublish("article-categories", [tips], () => true)).chosen, { targetUrl: "/faq", statusCode: "301" });
  await setPublishStatus("article-categories", [tips], "not_published");
  assert.equal((await reviewUnpublish("article-categories", [tips], () => true)).chosen, null, "none is a choice too");
  await setPublishStatus("article-categories", [tips], "draft");
  assert.equal((await reviewUnpublish("article-categories", [tips], () => true)).chosen, undefined);
  assert.deepEqual([journal.redirectTo, journal.targets], ["/", [{ path: "/", title: "Home" }, { path: "/faq", title: "FAQ" }]]);
  const found = async (target: string) => (await review(target)).targetFound;
  for (const known of ["/", "/faq/", "/fr/faq?x=1", "/blog/category/tips", "https://elsewhere.example/x"]) assert.equal(await found(known), true, known);
  for (const unknown of ["/authors", "/blog/category/gone"]) assert.equal(await found(unknown), false, unknown);
  await assert.rejects(review("/blog/category/news"), /comes off the website too/);
  await setPublishStatus("page-settings", [pages[2].id], "not_published");
  await publishQueued();
  assert.equal(await found("/faq"), false);
  assert.ok(tips);
});

test("a redirect lasts as long as its page is off, and no longer", async t => {
  fixture(t);
  const [a, b] = [await category("a"), await category("b")];
  const go = (ids: string[], status: PublishStatus, targetUrl?: string) => setPublishStatus("article-categories", ids, status, targetUrl ? { targetUrl, statusCode: "302" } : null);
  const served = async () => (await liveRedirects()).map(({ sourcePath, targetUrl }) => `${sourcePath} > ${targetUrl}`);
  await go([a], "not_published", "/faq");
  await go([a], "draft");
  assert.equal((await rules()).length, 0, "called off, so its address is free again");

  await go([a], "not_published", "/faq");
  await saveRecord("article-categories", a, { ...await getRecord("article-categories", a), publishStatus: "not_published" });
  await publishQueued();
  assert.deepEqual(await served(), ["blog/category/a > /faq"], "saving it once more keeps the choice");
  await go([a, b], "not_published", "/blog");
  assert.deepEqual(await served(), ["blog/category/a > /faq"], "one that is off already isn’t changed by the rest of a selection");
  await publishQueued();
  assert.deepEqual((await served()).sort(), ["blog/category/a > /faq", "blog/category/b > /blog"]);

  // Another item takes the address over, and leaves without a redirect.
  await deleteRecord("article-categories", a);
  const next = await category("a");
  await go([next], "not_published");
  await publishQueued();
  assert.deepEqual(await served(), ["blog/category/b > /blog"]);
});

test("visitors are never sent in a circle, in any language", async t => {
  fixture(t);
  const [a, b] = [await category("a"), await category("b")];
  const go = (id: string, targetUrl: string) => setPublishStatus("article-categories", [id], "not_published", { targetUrl, statusCode: "302" });
  await go(a, "/blog/category/b");
  await assert.rejects(go(b, "/fr/blog/category/b"), /comes off the website too/);
  await assert.rejects(go(b, "/blog/category/a"), /redirects back to/);
  await assert.rejects(reviewUnpublish("article-categories", [b], () => true, { targetUrl: "/blog/category/a", statusCode: "302" }), /redirects back to/);
  assert.equal((await reviewUnpublish("article-categories", [b], () => true, { targetUrl: "/", statusCode: "302" })).targetFound, false);
  const c = await category("c");
  assert.equal((await reviewUnpublish("article-categories", [c], () => true, { targetUrl: "/blog/category/a", statusCode: "302" })).targetFound, false, "it is about to go");
  await publishQueued();
});

test("an unfinished page can come off, and only the unpublish call may queue that", async t => {
  fixture(t);
  const page = await createSystemRecord("page-settings", { pageName: "About", pagePath: "/about" });
  await saveRecord("page-settings", page.id, { ...page, publishStatus: "draft", values: { ...page.values, pageName: "" } });
  await setPublishStatus("page-settings", [page.id], "not_published");
  assert.equal((await publishQueued()).published, 1);
  assert.equal(shownStatus("page-settings", await getRecord("page-settings", page.id)), "not_published");
  const home = await createSystemRecord("page-settings", { pageName: "Home", pagePath: "/" });
  const echoed = await saveRecord("page-settings", home.id, { ...home, publishStatus: "queued_to_unpublish" });
  assert.notEqual(echoed.publishStatus, "queued_to_unpublish");
});

test("publishing something else leaves a waiting item and its redirect alone", async t => {
  fixture(t);
  const redirect = { targetUrl: "/faq", statusCode: "301" } as const;
  const [a, b] = [await category("a"), await category("b")];
  const page = await createSystemRecord("page-settings", { pageName: "About", pagePath: "/about" });
  await setPublishStatus("article-categories", [a], "not_published", redirect);
  await setPublishStatus("page-settings", [page.id], "not_published", redirect);
  await live("faqs", { question: "Why?", answer: "Because.", topic: "general" });
  assert.equal((await rules()).length, 2);
  assert.deepEqual(await liveRedirects(), [], "both are still on the website");
  await setPublishStatus("article-categories", [b], "not_published");
  await publishQueued();
  assert.deepEqual((await liveRedirects()).map(({ sourcePath, targetUrl }) => [sourcePath, targetUrl]).sort(), [["about", "/faq"], ["blog/category/a", "/faq"]]);
});

test("a page with a short address isn't taken for a language", async t => {
  fixture(t);
  const add = async (pagePath: string) => (await createSystemRecord("page-settings", { pageName: pagePath, pagePath })).id;
  const [ai, tools] = [await add("/ai"), await add("/tools")];
  const to = (targetUrl: string) => ({ targetUrl, statusCode: "302" as const });
  const review = async (id: string, target: string) => (await reviewUnpublish("page-settings", [id], () => true, to(target))).targetFound;
  assert.deepEqual([await review(tools, "/ai"), await review(tools, "/fr/ai")], [true, true]);
  await assert.rejects(setPublishStatus("page-settings", [ai], "not_published", to("/ai")), /comes off the website too/);
  await setPublishStatus("page-settings", [ai], "not_published", to("/tools"));
  assert.equal(await review(await add("/other"), "/ai"), false, "it is about to go");
  await assert.rejects(setPublishStatus("page-settings", [tools], "not_published", to("/ai")), /redirects back to/);
  await publishQueued();
});

test("a page that waits to come off can still be edited, and one that stays off after all isn't queued", async t => {
  fixture(t);
  const { id } = await createSystemRecord("page-settings", { pageName: "About", pagePath: "/about" });
  const shown = async () => shownStatus("page-settings", await getRecord("page-settings", id));
  const edit = async (values: CmsRecord["values"]) => {
    const page = await getRecord("page-settings", id);
    await saveRecord("page-settings", id, { ...page, values: { ...page.values, ...values } });
  };
  await saveRecord("page-settings", id, { ...await getRecord("page-settings", id), publishStatus: "draft", values: { pageName: "", pagePath: "/about" } });
  await setPublishStatus("page-settings", [id], "not_published");
  await edit({ metaTitle: "About us" });
  assert.equal(await shown(), "queued_to_unpublish");
  await publishQueued();
  await edit({ pageName: "About" });
  await setPublishStatus("page-settings", [id], "queued_to_publish");
  await setPublishStatus("page-settings", [id], "not_published");
  assert.equal(await shown(), "not_published");
});

test("a redirect of staff's own can't hide an article that still waits to come off", async t => {
  fixture(t);
  await live("authors", { name: "Ada", slug: "ada", role: "Writer", bio: "Writes." });
  await category("news");
  const id = await live("articles", { title: "First", slug: "first", author: "ada", category: "news", body: "Words", excerpt: "Words", coverImage: cover, publishedAt: "2026-12-01T00:00:00.000Z" });
  await setPublishStatus("articles", [id], "not_published");
  const add = () => createRecord("redirect-rules", { sourcePath: "/blog/first", targetUrl: "/faq" });
  await assert.rejects(add(), /would hide article/);
  await publishQueued();
  await add();
});
