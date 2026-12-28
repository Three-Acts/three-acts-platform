import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { collectionRegistry, type CmsRecord, type ListRecordsResult } from "../../domains/cms-schema/index.js";
import records from "../../routes/cms/collections/[collectionId]/records.js";
import type { ApiResponse } from "../http.js";
import { MemoryDataStore } from "./memory-store.js";
import { setDataStoreForTests } from "./resolve-store.js";
import { saveRecord, setPublishStatus } from "./service.js";

const articles = collectionRegistry.find(({ id }) => id === "articles")!;

async function largeSite(t: TestContext, body: string) {
  const store = Object.assign(new MemoryDataStore(), {
    recordsByIds: async (_collection: unknown, ids: string[]) => {
      // PostgreSQL refuses the whole question when one id isn't a UUID.
      if (ids.includes("missing")) throw { code: "22P02", message: 'invalid input syntax for type uuid: "missing"', details: null, hint: null };
      return found.filter(({ id }) => ids.includes(id));
    }
  });
  setDataStoreForTests(store);
  const original = { ...process.env };
  process.env.CMS_AUTH_MODE = "open";
  t.after(() => { setDataStoreForTests(undefined); process.env = original; });
  await store.insertRecords(articles, Array.from({ length: 12 }, (_, index) => ({
    publishStatus: "not_published" as const, values: { title: `Article ${index}`, slug: `large-article-${index}`, body }
  })));
  const found: CmsRecord[] = (await store.listRecords(articles, { search: "large-article" })).records;
  return { store, found };
}

async function list(query: Record<string, string>) {
  let answer: ApiResponse<ListRecordsResult> | undefined;
  const response = {
    setHeader() { return this; },
    status() { return this; },
    json(value: ApiResponse<ListRecordsResult>) { answer = value; return this; }
  };
  await records({ method: "GET", headers: {}, query: { collectionId: "articles", ...query } } as unknown as VercelRequest, response as unknown as VercelResponse);
  assert.ok(answer?.ok);
  return answer.data;
}

test("a list too big for one answer ends early only for a client that asks for the rest", async (t) => {
  await largeSite(t, "a".repeat(1_000_000));
  const whole = await list({});
  assert.equal(whole.records.length, whole.total, "other clients never get part of a list without knowing");
  const part = await list({ partial: "1" });
  assert.ok(part.records.length > 0 && part.records.length < part.total);
  assert.equal(part.total, whole.total);
  assert.ok(JSON.stringify(part).length < 4_000_000);
});

test("saving reads the whole collection only when a value that must be unique changed", async (t) => {
  const { store, found: [record, other] } = await largeSite(t, "Text.");
  const reads = t.mock.method(store, "listRecords");
  const listed = () => reads.mock.calls.filter(({ arguments: [collection] }) => collection.id === "articles").length;
  const saved = await saveRecord("articles", record!.id, { ...record!, values: { ...record!.values, title: "Retitled" } });
  assert.equal(saved.values.title, "Retitled");
  assert.equal(listed(), 0);
  await assert.rejects(
    saveRecord("articles", record!.id, { ...saved, values: { ...saved.values, slug: other!.values.slug! } }), { code: "validation" }
  );
  assert.equal(listed(), 1);
});

test("changing the status of many items reads them together", async (t) => {
  const { store, found } = await largeSite(t, "Text.");
  const reads = t.mock.method(store, "getRecord");
  await setPublishStatus("articles", found.map(({ id }) => id), "draft");
  assert.equal(reads.mock.callCount(), 0);
  await assert.rejects(setPublishStatus("articles", [found[0]!.id, "missing"], "draft"), { code: "not_found" });
});
