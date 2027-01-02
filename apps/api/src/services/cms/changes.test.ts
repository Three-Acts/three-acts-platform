import assert from "node:assert/strict";
import test from "node:test";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { collectionRegistry } from "../../domains/cms-schema/index.js";
import changes from "../../routes/cms/changes.js";
import { MemoryDataStore } from "./memory-store.js";
import { setDataStoreForTests } from "./resolve-store.js";

async function ask(query: Record<string, string>) {
  let answer: { ok: boolean; data?: { version: string }; error?: { code: string } } | undefined;
  const response = { setHeader() { return this; }, status() { return this; }, json(value: typeof answer) { answer = value; return this; } };
  await changes({ method: "GET", headers: {}, query } as unknown as VercelRequest, response as unknown as VercelResponse);
  return answer!;
}

test("a collection's version moves when something in it is added, saved, queued or deleted", async (t) => {
  const store = new MemoryDataStore();
  setDataStoreForTests(store);
  const original = { ...process.env };
  process.env.CMS_AUTH_MODE = "open";
  t.after(() => { setDataStoreForTests(undefined); process.env = original; });
  const articles = collectionRegistry.find(({ id }) => id === "articles")!;
  const version = async () => (await ask({ collectionId: "articles" })).data!.version;
  const seen = [await version()];
  assert.equal(await version(), seen[0]);
  const moved = async () => {
    const next = await version();
    assert.ok(!seen.includes(next), `${next} is new`);
    seen.push(next);
  };
  const [added] = await store.insertRecords(articles, [{ publishStatus: "not_published", values: { title: "One", slug: "one" } }]);
  await moved();
  await new Promise((resolve) => setTimeout(resolve, 5));
  const saved = await store.updateRecord(articles, { ...added, values: { ...added.values, title: "Two" } }, added.modifiedAt);
  await moved();
  await store.updateRecord(articles, { ...added, publishStatus: "queued_to_publish" }, (saved as typeof added).modifiedAt);
  await moved();
  await store.deleteRecord(articles, added.id);
  assert.notEqual(await version(), seen.at(-1));
  assert.equal((await ask({})).error?.code, "invalid_query");
  assert.equal((await ask({ collectionId: "nothing" })).error?.code, "not_found");
});
