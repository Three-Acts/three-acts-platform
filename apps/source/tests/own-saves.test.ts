import assert from "node:assert/strict";
import { test } from "node:test";
import { collectionRegistry } from "@three-acts/authoring/cms";
import { setEditorLocked } from "../src/auth/editor-lock";
import { CmsError, type CmsRecord } from "../src/cms/types";
import { createOwnSaves } from "../src/workspace/own-saves";

const collectionOf = (id: string) => collectionRegistry.find((collection) => collection.id === id)!;
const record = (values: CmsRecord["values"]): CmsRecord => ({ id: "one", values, publishStatus: "draft", modifiedAt: "v1", createdAt: "v0", liveValues: null }) as unknown as CmsRecord;

/** Loses the answer to a save of `sent`, which the API kept as `kept`, then saves again. */
async function saveAgain(collectionId: string, sent: CmsRecord["values"], kept: CmsRecord["values"], { isOpen = true, signedOut = false, queued = [false, false] } = {}) {
  const status = (isQueued: boolean) => ({ publishStatus: isQueued ? "queued_to_publish" as const : "draft" as const });
  const collection = collectionOf(collectionId);
  const stored = { ...record(kept), ...status(queued[0]), modifiedAt: "v2" };
  const ownSaves = createOwnSaves({ getRecord: async () => {
    if (signedOut) { setEditorLocked(true); setEditorLocked(false); }
    return stored;
  } });
  let lost = true;
  const save = async (expected?: string) => {
    if (lost) { lost = false; throw new CmsError("unavailable", "No answer"); }
    if (expected !== stored.modifiedAt) throw new CmsError("conflict", "Someone else saved this");
    return stored;
  };
  const options = { save, isOpen: () => isOpen };
  await assert.rejects(ownSaves.send(collection, { ...record(sent), ...status(queued[0]) }, "v1", options), { code: "unavailable" });
  return ownSaves.send(collection, { ...record({ ...sent, more: "typed since" }), ...status(queued[1]) }, "v1", options);
}

test("our own save is recognised when the API stores the value its own way", async () => {
  const article = { title: "Title", slug: "title" };
  const cases: Array<[string, string, CmsRecord["values"], CmsRecord["values"]]> = [
    ["a cleared translation is left out", "articles",
      { ...article, translations: JSON.stringify({ fr: { title: "", excerpt: "Extrait" } }) },
      { ...article, translations: JSON.stringify({ fr: { excerpt: "Extrait" } }) }],
    ["the last translation cleared leaves none", "articles",
      { ...article, translations: JSON.stringify({ fr: { title: "  " } }) }, { ...article, translations: "" }],
    ["a discount code is stored in capitals", "discount-codes", { code: " summer10 " }, { code: "SUMMER10" }]
  ];
  for (const [name, collectionId, sent, kept] of cases) {
    assert.equal((await saveAgain(collectionId, sent, kept)).modifiedAt, "v2", name);
  }
});

/** Saves a count, gets no answer, and saves it again with `current` stored. */
async function stockAfterLostAnswer(typed: number, stockFrom: number, current: number) {
  const collection = collectionOf("products");
  const stored = { ...record({ title: "Mug", inventory: current, availability: "in_stock" }), modifiedAt: "v2" };
  const ownSaves = createOwnSaves({ getRecord: async () => stored });
  let answers = false;
  const options = { isOpen: () => true, stockFrom, save: async (expected?: string) => {
    if (!answers) throw new CmsError("unavailable", "No answer");
    if (expected !== "v2") throw new CmsError("conflict", "Changed");
    return stored;
  } };
  const sent = record({ title: "Mug", inventory: typed, availability: "low_stock" });
  await assert.rejects(ownSaves.send(collection, sent, "v1", options), { code: "unavailable" });
  answers = true;
  return ownSaves.send(collection, sent, "v1", options);
}

test("a stock change whose answer was lost is never added again unseen", async () => {
  assert.equal((await stockAfterLostAnswer(5, 5, 4)).modifiedAt, "v2", "the text was saved and one sold since");
  for (const current of [15, 14]) await assert.rejects(stockAfterLostAnswer(15, 5, current), { code: "conflict" }, "whoever typed it looks at the count");
});

test("someone else's save is still a conflict", async () => {
  const article = { title: "Mine", slug: "mine" };
  await assert.rejects(saveAgain("articles", article, { ...article, title: "Theirs" }), { code: "conflict" });
  await assert.rejects(
    saveAgain("articles", { ...article, translations: JSON.stringify({ fr: { title: "" } }) }, { ...article, translations: JSON.stringify({ fr: { title: "Leur titre" } }) }),
    { code: "conflict" }
  );
});

test("nothing is sent again once another item is open, or after signing in again", async () => {
  const article = { title: "Title", slug: "title" };
  await assert.rejects(saveAgain("articles", article, article, { signedOut: true }), { code: "conflict" });
  await assert.rejects(saveAgain("articles", article, article, { isOpen: false }), { code: "conflict" });
});

test("a save never takes an item out of the queue unasked", async () => {
  const article = { title: "Title", slug: "title" };
  await assert.rejects(saveAgain("articles", article, article, { queued: [true, false] }), { code: "conflict" });
  assert.equal((await saveAgain("articles", article, article, { queued: [true, true] })).modifiedAt, "v2");
});
