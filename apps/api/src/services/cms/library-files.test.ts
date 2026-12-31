import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test, { type TestContext } from "node:test";
import handler from "../../../api/index.js";
import { collectionRegistry, serializeFileValue, serializeImageGallery, serializeImageValue, serializeLinkValue, type CmsRecord } from "../../domains/cms-schema/index.js";
import { MemoryBlobStore, MemoryDataStore } from "./memory-store.js";
import { setBlobStoreForTests, setDataStoreForTests } from "./resolve-store.js";
import { collectDeletedFiles, createRecord, deleteRecord, importRecords, saveRecord, uploadAsset } from "./service.js";

const collection = (id: string) => collectionRegistry.find((item) => item.id === id)!;
const library = collection("media-library");
const row = (id: string, values: CmsRecord["values"], liveValues?: CmsRecord["values"]): CmsRecord => ({
  id, values, liveValues, createdAt: "2026-11-25T00:00:00Z", modifiedAt: "2026-11-25T00:00:00Z", publishStatus: "draft"
});

function setup(t: TestContext, content: Record<string, CmsRecord[]> = {}) {
  const blobs = new MemoryBlobStore();
  const store = new MemoryDataStore(() => content);
  setDataStoreForTests(store);
  setBlobStoreForTests(blobs);
  t.after(() => {
    setDataStoreForTests(undefined);
    setBlobStoreForTests(undefined);
  });
  const assets = async () => (await store.listRecords(library, {})).records;
  return { blobs, store, assets };
}

const upload = (collectionId: string, field: string, fileName: string, contentType: string) =>
  uploadAsset(collectionId, field, { fileName, contentType, size: 1, data: "YQ==" });
const photo = (name = "Sports Day.JPG", field = "coverImage") => upload("articles", field, name, "image/jpeg");
const cover = (src: string, extra = {}) => ({ coverImage: serializeImageValue({ src, fileName: "Sports Day.JPG", size: 1, width: 1600, height: 900, alt: "Pupils running", ...extra }) });

test("a photo uploaded inside an item is in Assets once the item is saved, and can be taken offline from there", async (t) => {
  const { assets, blobs, store } = setup(t);
  const { url } = await photo();
  assert.deepEqual(await assets(), [], "nothing shows before the item is saved");

  const item = await createRecord("articles", { title: "Sports day", ...cover(url) });
  const [asset, ...others] = await assets();
  assert.equal(others.length, 0);
  const { assetName, altText, file, fileType, fileSize, width, height, license } = asset.values;
  assert.deepEqual({ assetName, altText, file, fileType, fileSize, width, height, license },
    { assetName: "Sports Day.JPG", altText: "Pupils running", file: url, fileType: "image/jpeg", fileSize: 1, width: 1600, height: 900, license: "owned" });
  assert.deepEqual(await store.listFileDeletions(), [], "the upload no longer waits to be reclaimed");

  await assert.rejects(deleteRecord("media-library", asset.id), /still in use/);
  await deleteRecord("articles", item.id);
  assert.equal((await assets()).length, 1, "deleting the item leaves its photo in Assets");
  await deleteRecord("media-library", asset.id);
  const live = new Date(Date.now() + 60_000).toISOString();
  await store.markFileDeletionsPublished(live);
  assert.ok(blobs.has(url));
  await collectDeletedFiles(live);
  assert.deepEqual(blobs.urls(), []);
});

test("every kind of field files its uploads, each once, also in blocks, translations and imports", async (t) => {
  const { assets } = setup(t);
  const [one, two] = await Promise.all([photo("One.png"), photo("Two.png")]);
  const product = await createRecord("products", {
    title: "Mug", slug: "mug", sku: "MUG", price: 10, currency: "ZAR",
    images: serializeImageGallery([{ src: one.url, fileName: "One.png" }, { src: two.url, fileName: "Two.png" }, { src: one.url }])
  });
  assert.deepEqual((await assets()).map(({ values }) => values.assetName).sort(), ["One.png", "Two.png"]);
  const saved = await saveRecord("products", product.id, { ...product, values: { ...product.values, title: "Big mug" } });
  assert.equal((await assets()).length, 2, "saving again adds nothing");

  const sheet = await upload("products", "specSheet", "Care guide.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  const evidence = await upload("redirect-rules", "evidence", "Old links.csv", "text/csv");
  await saveRecord("products", product.id, { ...saved, values: { ...saved.values, specSheet: serializeFileValue({ src: sheet.url, fileName: "Care guide.docx" }) } });
  await importRecords("redirect-rules", [{ sourcePath: "/old", targetUrl: "/new", evidence: evidence.url }]);
  const names = (await assets()).map(({ values }) => values.assetName);
  assert.ok(names.includes("Care guide.docx"));
  assert.ok(names.includes("old-links.csv"), "a field that stores only an address keeps the storage name");

  // Nested JSON, as blocks and translations store it.
  const [nested, linked] = await Promise.all([photo("Nested.png"), photo("Linked.png")]);
  await createRecord("articles", { title: "Blocks", body: JSON.stringify({ rows: [JSON.stringify({ src: nested.url, fileName: "Nested.png" })], link: serializeLinkValue({ type: "file", href: linked.url, fileName: "Linked.png" }) }) });
  const all = (await assets()).map(({ values }) => values.assetName);
  assert.ok(all.includes("Nested.png") && all.includes("Linked.png"));
});

test("an upload nobody saved never reaches Assets and is reclaimed after a day", async (t) => {
  const { assets, blobs, store } = setup(t);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  await photo();
  const kept = await photo();
  await createRecord("articles", { title: "Kept", ...cover(kept.url) });
  async function publish(hours: number) {
    t.mock.timers.tick(hours * 3_600_000);
    const now = new Date().toISOString();
    await store.markFileDeletionsPublished(now);
    await collectDeletedFiles(now);
  }
  await publish(20);
  assert.equal(blobs.urls().length, 2);
  await publish(5);
  assert.deepEqual(blobs.urls(), [kept.url]);
  assert.deepEqual((await assets()).map(({ values }) => values.file), [kept.url]);
  const late = await photo();
  t.mock.timers.tick(24 * 3_600_000);
  await assert.rejects(createRecord("articles", { title: "Too late", ...cover(late.url) }), /queued for deletion/);
});

test("a failure to file it never fails the save, keeps the photo, and the next save files it", async (t) => {
  const { assets, blobs, store } = setup(t);
  t.mock.method(console, "error", () => undefined);
  const { url } = await photo();
  const insert = store.insertRecords.bind(store);
  const broken = t.mock.method(store, "insertRecords", async (...args: Parameters<typeof insert>) => {
    if (args[0].id === library.id) throw new Error("offline");
    return insert(...args);
  });
  const item = await createRecord("articles", { title: "Sports day", ...cover(url) });
  assert.deepEqual(await assets(), []);
  const later = new Date(Date.now() + 48 * 3_600_000).toISOString();
  await store.markFileDeletionsPublished(later);
  await collectDeletedFiles(later);
  assert.ok(blobs.has(url), "a file in use is never reclaimed");
  broken.mock.restore();
  await Promise.all(["A", "B"].map((title) => saveRecord("articles", item.id, { ...item, values: { ...item.values, title } })));
  assert.deepEqual((await assets()).map(({ values }) => values.file), [url]);
});

test("Assets takes any type a file field takes", async (t) => {
  setup(t);
  for (const [name, type] of [
    ["Menu.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    ["Prices.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
    ["Jingle.mp3", "audio/mpeg"], ["Press kit.zip", "application/zip"], ["Unknown.abc", ""]
  ]) assert.ok((await upload("media-library", "file", name, type)).url);
});

test("files from before are counted and added without moving or deleting any, and visitors' files stay out", async (t) => {
  const old = (path: string) => `/dev-storage/${path}`;
  const id = (digit: number) => `42b16320-8808-480b-8231-83302a784ba${digit}`;
  const used = `cms-assets/articles/coverImage/${id(1)}-pupils.jpg`;
  const orphan = `cms-assets/articles/coverImage/${id(2)}-withdrawn.jpg`;
  const slip = `cms-documents/form_submissions/attachment/${id(3)}-slip.pdf`;
  const pasted = `cms-documents/other/file/${id(4)}-visitor.pdf`;
  const deleted = `cms-assets/media_library/file/${id(5)}/deleted.jpg`;
  const listed = `cms-assets/media_library/file/${id(6)}/listed.jpg`;
  const { assets, blobs, store } = setup(t, {
    articles: [row("news", { title: "News" }, { title: "News", coverImage: serializeImageValue({ src: old(used), fileName: "Pupils.JPG", alt: "Pupils" }) })],
    "form-submissions": [row("sent", { attachment: old(pasted) })],
    "media-library": [row("listed", { assetName: "listed.jpg", file: old(listed) })]
  });
  for (const path of [used, orphan, slip, pasted, deleted, listed]) {
    const [bucket, ...rest] = path.split("/");
    await blobs.upload({ bucket, path: rest.join("/"), contentType: path.endsWith("pdf") ? "application/pdf" : "image/jpeg", data: Buffer.from("a") });
  }
  await store.queueFileDeletions([old(deleted)], new Date().toISOString());
  await photo("Waiting.jpg");
  const before = blobs.urls();

  const env = process.env;
  process.env = { NODE_ENV: "test", PUBLISH_TOKEN: "demo", AUTH_SECRET: "library-files-fixture" };
  const server = createServer(handler).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { process.env = env; server.close(); });
  const request = async (method: string, token = "demo") => {
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/cms/media/unlisted`, { method, headers: { authorization: `Bearer ${token}` } });
    return { status: response.status, data: (await response.json()).data };
  };
  assert.equal((await request("GET", "wrong")).status, 401);
  assert.deepEqual((await request("GET")).data, { total: 2, unused: 1 });
  assert.equal((await assets()).length, 1, "counting changes nothing");
  assert.deepEqual((await request("POST")).data, { added: 2, remaining: 0 });
  assert.deepEqual((await request("GET")).data, { total: 0, unused: 0 });
  assert.deepEqual((await request("POST")).data, { added: 0, remaining: 0 });

  const added = (await assets()).filter((asset) => asset.id !== "listed").map(({ values }) => [values.assetName, values.altText, values.file, values.license]).sort();
  assert.deepEqual(added, [["Pupils.JPG", "Pupils", old(used), "unknown"], ["withdrawn.jpg", "", old(orphan), "unknown"]]);
  assert.deepEqual(blobs.urls(), before);

  const withdrawn = (await assets()).find(({ values }) => values.file === old(orphan))!;
  await deleteRecord("media-library", withdrawn.id);
  const live = new Date(Date.now() + 60_000).toISOString();
  await store.markFileDeletionsPublished(live);
  await collectDeletedFiles(live);
  assert.ok(!blobs.has(old(orphan)), "a file nobody could find can now be deleted");
  assert.ok(blobs.has(old(slip)) && blobs.has(old(pasted)));
});
