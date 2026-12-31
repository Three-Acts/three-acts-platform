import assert from "node:assert/strict";
import test from "node:test";
import { collectionRegistry, followedMoves, type CmsRecord } from "../../domains/cms-schema/index.js";
import { cloneSeedCollections } from "../../domains/cms-schema/seed/index.js";
import { getLiveProduct, listApprovedReviews } from "../shop/catalogue.js";
import { MemoryDataStore } from "./memory-store.js";
import { setDataStoreForTests } from "./resolve-store.js";
import { validatePublicationProjection } from "./selected-publication.js";
import { getRecord, publishQueued, saveRecord, setPublishStatus } from "./service.js";

const row = (id: string, slug: string, live?: string) => ({ id, values: { slug }, liveValues: live === undefined ? null : { slug: live } }) as unknown as CmsRecord;
const moves = (before: CmsRecord[], after: CmsRecord[]) => [...followedMoves(before, after, "slug")];

test("reviews follow the address the website shows", () => {
  assert.deepEqual(moves([row("a", "x", "x")], [row("a", "y", "x")]), [], "a saved rename waits for the publish");
  assert.deepEqual(moves([row("a", "y", "x")], [row("a", "y", "y")]), [["x", "y"]]);
  assert.deepEqual(moves([row("a", "x", "x"), row("b", "y", "y")], [row("a", "y", "y"), row("b", "x", "x")]), [["x", "y"], ["y", "x"]], "two products swap");
  assert.deepEqual(moves([row("a", "y", "x"), row("b", "x")], [row("a", "y", "x"), row("b", "z")]), [], "a draft leaves the live product's reviews");
  assert.deepEqual(moves([row("a", "y", "x")], [row("a", "y")]), [["x", "y"]], "taken down under its new name");
  assert.deepEqual(moves([row("a", "z", "x"), row("b", "x", "y")], [row("a", "z", "x"), row("b", "x")]), [], "taken down with a live product's address waiting: their reviews never mix");
});

test("a live product with a review gets another address, and the review goes with it", async (t) => {
  const seed = cloneSeedCollections();
  const slug = String(seed["product-reviews"].find(({ values }) => values.approved)!.values.product);
  const product = seed.products.find(({ values }) => values.slug === slug)!;
  seed.testimonials = seed.testimonials.filter(({ values }) => values.product !== slug);
  setDataStoreForTests(new MemoryDataStore(() => seed));
  t.after(() => setDataStoreForTests(undefined));
  const reviews = await listApprovedReviews(slug);
  assert.ok(reviews.length);

  const saved = await getRecord("products", product.id);
  await saveRecord("products", product.id, { ...saved, publishStatus: "draft", values: { ...saved.values, slug: "new-address" } });
  assert.equal((await listApprovedReviews(slug)).length, reviews.length, "the website keeps showing them until the publish");
  const [queued] = await setPublishStatus("products", [product.id], "queued_to_publish");
  await publishQueued(undefined, [{ collectionId: "products", id: product.id, modifiedAt: queued.modifiedAt }], "selected");
  assert.equal(await getLiveProduct(slug), undefined);
  assert.equal((await listApprovedReviews("new-address")).length, reviews.length);
});

test("only the website's own collections can hold an address back", async () => {
  const products = collectionRegistry.find(({ id }) => id === "products")!;
  const product = { ...cloneSeedCollections().products[0], publishStatus: "queued_to_publish" as const };
  product.liveValues = { ...product.values };
  product.values = { ...product.values, slug: "new-address" };
  const asked: string[] = [];
  await validatePublicationProjection([products], new Map([["products", [product]]]), async (id) => { asked.push(id); return []; }, undefined, [products]);
  assert.deepEqual(asked, ["products"]);
});

test("a product can't be taken down while the address it waits for is live on another one", async (t) => {
  const seed = cloneSeedCollections();
  const [a, b, bystander] = seed.products.filter(({ liveValues }) => liveValues);
  seed.testimonials = [];
  const [first, second] = [String(a.values.slug), String(b.values.slug)];
  seed["product-reviews"] = [a, b].map((product) => ({ ...seed["product-reviews"][0], id: `about-${product.id}`, values: { ...seed["product-reviews"][0].values, product: product.values.slug, approved: true, title: product.id } }));
  setDataStoreForTests(new MemoryDataStore(() => seed));
  t.after(() => setDataStoreForTests(undefined));
  const rename = async (id: string, slug: string) => {
    const saved = await getRecord("products", id);
    return saveRecord("products", id, { ...saved, publishStatus: "draft", values: { ...saved.values, slug } });
  };
  const titles = async (slug: string) => (await listApprovedReviews(slug)).map(({ title }) => title);
  const publish = async (ids: string[]) => {
    const queued = await setPublishStatus("products", ids, "queued_to_publish");
    await publishQueued(undefined, queued.map(({ id, modifiedAt }) => ({ collectionId: "products", id, modifiedAt })), "selected");
  };
  await rename(a.id, "between");
  const waiting = await rename(b.id, first);
  const refusal = { code: "validation", message: /still has on the website\. Publish that change first/ };
  await assert.rejects(setPublishStatus("products", [b.id], "not_published"), refusal);
  await assert.rejects(setPublishStatus("products", [b.id, bystander.id], "not_published"), refusal);
  await assert.rejects(saveRecord("products", b.id, { ...waiting, publishStatus: "not_published" }), refusal);
  assert.ok((await getRecord("products", bystander.id)).liveValues, "nothing else in the selection was taken down either");
  // As it says: the other change goes live first.
  await publish([a.id]);
  await setPublishStatus("products", [b.id], "not_published");
  assert.deepEqual([await titles("between"), await titles(first), await titles(second)], [[a.id], [b.id], []]);
});
