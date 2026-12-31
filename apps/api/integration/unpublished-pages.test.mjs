import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { once } from "node:events";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import { dispatch } from "../src/http/dispatch.ts";
import { MemoryDataStore } from "../src/services/cms/memory-store.ts";
import { setDataStoreForTests } from "../src/services/cms/resolve-store.ts";
import { createRecord, createSystemRecord, publishQueued, setPublishStatus } from "../src/services/cms/service.ts";
import { withWorkspace } from "../src/services/workspaces.ts";
import { buildWebsite, copyWebsite } from "./website.mjs";

const origin = "https://studio.example.test";
const image = "https://media.example.test/cover.webp";

/** Really builds the website before and after each publish, because a page is only gone once no file, list or menu has it. */
test("unpublished pages leave the built website at the next publish, and come back", { timeout: 300_000 }, async (t) => {
  Object.assign(process.env, { CMS_AUTH_MODE: "env", AUTH_SECRET: "fixture-auth-secret-fixture-auth-secret", PLATFORM_FEATURES: "auth,commerce,forms",
    R2_PUBLIC_ORIGIN: "https://media.example.test", CMS_WORKSPACES: JSON.stringify([{ slug: "studio", name: "Studio", members: [] }]) });
  setDataStoreForTests(new MemoryDataStore());
  const temp = await mkdtemp(resolve(tmpdir(), "three-acts-pages-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const api = createServer((request, response) => { void dispatch(request, response); });
  api.listen(0, "127.0.0.1");
  await once(api, "listening");
  t.after(() => api.close());
  const web = await copyWebsite(temp);

  const edit = (work) => withWorkspace({ headers: { "x-workspace": "studio" } }, true, work);
  const setStatus = (...args) => edit(() => setPublishStatus(...args));
  const publish = () => edit(() => publishQueued());
  const add = async (collectionId, values) => {
    const { id } = await edit(() => (collectionId === "page-settings" ? createSystemRecord : createRecord)(collectionId, values));
    await setStatus(collectionId, [id], "queued_to_publish");
    return id;
  };
  await add("site-settings", { siteName: "Studio", languages: "fr", allowIndexing: true });
  await add("authors", { name: "Ada", slug: "ada", bio: "Writes." });
  await add("article-categories", { name: "News", slug: "news" });
  const post = (title, slug, body) => add("articles", { title, slug, body, excerpt: title, author: "ada", category: "news", coverImage: image, publishedAt: "2026-12-01T00:00:00.000Z",
    translations: JSON.stringify({ fr: { title: title + " en français" } }) });
  const old = await post("Old prices", "old-prices", "Prices.");
  await post("Welcome", "welcome", "Read [our prices](/blog/old-prices) or [about us](/about).");
  await add("product-categories", { name: "Mugs", slug: "mugs" });
  const product = (title, slug) => add("products", { title, slug, sku: slug, category: "mugs", price: 10, currency: "USD", inventory: 3, availability: "in_stock",
    shortDescription: title, images: JSON.stringify([{ src: image }]) });
  const mug = await product("Blue mug", "blue-mug");
  await product("Red mug", "red-mug");
  const about = await add("page-settings", { pageName: "About", pagePath: "/about" });
  const privacy = await add("page-settings", { pageName: "Privacy", pagePath: "/privacy" });
  await publish();

  const dist = resolve(web, "dist");
  const read = (path) => readFile(resolve(dist, path), "utf8");
  const has = (path) => existsSync(resolve(dist, path, "index.html"));
  const build = async () => {
    await buildWebsite(web, "dist", { workspace: "studio", site: "main" }, `http://127.0.0.1:${api.address().port}`, origin);
    const { routes } = JSON.parse(await readFile(resolve(web, ".vercel/output/config.json"), "utf8"));
    /** The status and destination Vercel answers with, without following it. */
    const visit = (path) => {
      const route = routes.find(({ src, methods, headers }) => methods && headers?.Location && new RegExp(src).test(path));
      return route ? [route.status, path.replace(new RegExp(route.src), route.headers.Location)] : has("." + path) ? 200 : 404;
    };
    const [home, blog, shop, sitemap, llms, pages] = await Promise.all(["index.html", "blog/index.html", "shop/index.html", "sitemap.xml", "llms.txt", "three-acts-pages.json"].map(read));
    return { visit, home, blog, shop, sitemap, llms, pages: JSON.parse(pages) };
  };
  const everywhere = ["/blog/old-prices", "/fr/blog/old-prices", "/shop/blue-mug", "/fr/shop/blue-mug", "/about", "/fr/about", "/privacy", "/fr/privacy"];
  const online = (site) => {
    assert.deepEqual(everywhere.map(site.visit), everywhere.map(() => 200));
    for (const text of [site.sitemap, site.llms]) for (const path of ["/blog/old-prices", "/shop/blue-mug", "/about"]) assert.ok(text.includes(origin + path), path);
    assert.ok(site.blog.includes("Old prices") && site.shop.includes("Blue mug") && /<a href="\/about"/.test(site.home) && /<a href="\/privacy"/.test(site.home));
  };

  const before = await build();
  online(before);
  const route = (site, path) => site.pages.routes.find((page) => page.path === path);
  assert.ok(route(before, "/about").linkedFrom.some(({ path, title }) => path === "/blog/welcome" && title === "Welcome"), JSON.stringify(route(before, "/about")));
  assert.equal(route(before, "/about").inMenu, true);
  assert.equal(before.pages.detailRoutes.articles, "/blog/");

  await setStatus("articles", [old], "not_published", { targetUrl: "/blog", statusCode: "301" });
  await setStatus("products", [mug], "not_published", { targetUrl: "/shop", statusCode: "302" });
  await setStatus("page-settings", [about], "not_published", { targetUrl: "/contact", statusCode: "302" });
  await setStatus("page-settings", [privacy], "not_published");
  // A rebuild for any other reason leaves them where they are.
  online(await build());

  assert.deepEqual(await publish(), { published: 4 });
  const after = await build();
  assert.deepEqual(everywhere.map(after.visit), [
    [301, "/blog"], [301, "/fr/blog"], [302, "/shop"], [302, "/fr/shop"], [302, "/contact"], [302, "/fr/contact"], 404, 404
  ]);
  for (const path of everywhere) assert.ok(!has("." + path), path);
  for (const text of [after.sitemap, after.llms]) for (const path of everywhere) assert.ok(!text.includes(origin + path + "<") && !text.includes(origin + path + ")"), path);
  assert.ok(!after.blog.includes("Old prices") && !after.shop.includes("Blue mug") && after.shop.includes("Red mug"));
  for (const html of [after.home, await read("404.html"), await read("fr/index.html")]) assert.doesNotMatch(html, /href="(?:\/fr)?\/(?:about|privacy)"/);
  assert.deepEqual([route(after, "/about").offline, route(after, "/privacy").offline, route(after, "/contact").offline], [true, true, undefined], "still listed in Source");

  for (const [collectionId, id] of [["articles", old], ["products", mug], ["page-settings", about], ["page-settings", privacy]]) await setStatus(collectionId, [id], "queued_to_publish");
  await publish();
  online(await build());
});
