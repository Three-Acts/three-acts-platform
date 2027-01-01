import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { collectionRegistry, serializeFileValue, serializeImageGallery, serializeImageValue, serializeLinkValue } from "../../domains/cms-schema/index.js";
import { mentionsUpload } from "./site-buckets.js";
import { MemoryBlobStore, MemoryDataStore } from "./memory-store.js";
import { setBlobStoreForTests, setDataStoreForTests } from "./resolve-store.js";
import { collectDeletedFiles, createRecord, deleteRecord, importRecords, saveRecord, uploadAsset } from "./service.js";

const collection = (id: string) => collectionRegistry.find((item) => item.id === id)!;
const library = collection("media-library");

function setup(t: TestContext) {
  const blobs = new MemoryBlobStore();
  const store = new MemoryDataStore(() => ({}));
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
  // Replacing a file checks that the new one is of the same kind, so none goes without a type.
  assert.deepEqual((await assets()).map(({ values }) => values.fileType).sort(), ["application/octet-stream", "image/png", "image/png", "text/csv"]);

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

test("a failure to file it never fails the save, keeps the photo, and the next save that day files it", async (t) => {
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
  broken.mock.restore();
  await Promise.all(["A", "B"].map((title) => saveRecord("articles", item.id, { ...item, values: { ...item.values, title } })));
  assert.deepEqual((await assets()).map(({ values }) => values.file), [url]);

  const other = await photo("Other.png");
  t.mock.method(store, "insertRecords", async (...args: Parameters<typeof insert>) => {
    if (args[0].id === library.id) throw new Error("offline");
    return insert(...args);
  });
  await createRecord("articles", { title: "Linked", body: `Look at ${other.url}.` });
  const later = new Date(Date.now() + 48 * 3_600_000).toISOString();
  await store.markFileDeletionsPublished(later);
  await collectDeletedFiles(later);
  assert.ok(blobs.has(other.url), "a file in use is never reclaimed");
});

test("Assets takes any type a file field takes", async (t) => {
  setup(t);
  for (const [name, type] of [
    ["Menu.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    ["Prices.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
    ["Jingle.mp3", "audio/mpeg"], ["Press kit.zip", "application/zip"], ["Unknown.abc", ""]
  ]) assert.ok((await upload("media-library", "file", name, type)).url);
});

test("a file whose name holds an ID of its own is filed, and so is one a sentence or a share link points to", async (t) => {
  const { assets, blobs, store } = setup(t);
  const name = "42b16320-8808-480b-8231-83302a784ba1.png";
  const [one, two, linked, shared] = await Promise.all([photo(name), photo(name), photo("Map.png"), photo("Poster.png")]);
  await createRecord("articles", { title: "News", ...cover(one.url, { fileName: name }), body: `See ${two.url}, or the map at ${linked.url}. [Share](https://wa.me/?text=${encodeURIComponent(shared.url)})` });
  assert.deepEqual((await assets()).map(({ values }) => values.file).sort(), [one.url, two.url, linked.url, shared.url].sort());
  assert.deepEqual(await store.listFileDeletions(), []);
  for (const { id } of await assets()) await assert.rejects(deleteRecord("media-library", id), /still in use/);
  assert.equal(blobs.urls().length, 4);
});

test("a photo can be deleted when a newer copy of it carries its name", async (t) => {
  const { assets } = setup(t);
  const id = (digit: number) => `42b16320-8808-480b-8231-83302a784ba${digit}`;
  // As a visitor would save them, from storage that keeps the ID in the folder or in the name.
  for (const [name, own] of [["pupils.jpg", `/${id(1)}/pupils.jpg`], [`pupils_${id(1)}.jpg`, `/media/pupils_${id(1)}.jpg`]]) {
    assert.ok(mentionsUpload(`{"src":"https://a.test/media_library/file${own}"}`, id(1)), name);
    assert.ok(mentionsUpload(encodeURIComponent(`https://a.test/media_library/file${own}`), id(1)), name);
  }
  assert.ok(!mentionsUpload(`{"src":"https://a.test/media/pupils-${id(1)}_${id(2)}.jpg","fileName":"pupils_${id(1)}.jpg"}`, id(1)));

  const original = await photo("Pupils.jpg");
  const item = await createRecord("articles", { title: "Sports day", ...cover(original.url) });
  const [asset] = await assets();
  const name = `pupils_${asset.id}.jpg`;
  const blurred = await photo(name);
  await saveRecord("articles", item.id, { ...item, values: { ...item.values, ...cover(blurred.url, { fileName: name }) } });
  await deleteRecord("media-library", asset.id);
  const [left] = await assets();
  assert.equal(left.values.file, blurred.url);
  await assert.rejects(deleteRecord("media-library", left.id), /still in use/);
});

test("saving never waits for file storage", async (t) => {
  const { assets, blobs } = setup(t);
  const { url } = await photo();
  for (const method of ["upload", "delete"] as const) t.mock.method(blobs, method, () => new Promise(() => undefined));
  await createRecord("articles", { title: "Sports day", ...cover(url) });
  assert.equal((await assets()).length, 1);
});
