import assert from "node:assert/strict";
import test from "node:test";
import { createRestCmsBackend, type RestCmsBackendOptions } from "../src/cms/rest-backend";

function api(answers: (offset: number, limit: number | null) => { ids: string[]; total: number }) {
  const asked: string[] = [];
  const apiFetch: RestCmsBackendOptions["apiFetch"] = async <T>(path: `/${string}`) => {
    const url = new URL(path, "https://source.example");
    asked.push(url.search);
    const limit = url.searchParams.get("limit");
    const { ids, total } = answers(Number(url.searchParams.get("offset") ?? 0), limit === null ? null : Number(limit));
    return { records: ids.map((id) => ({ id })), total } as T;
  };
  return { asked, data: createRestCmsBackend({ apiFetch }).data };
}
const all = Array.from({ length: 7 }, (_, index) => `r${index}`);

test("a list the API sends in parts arrives whole and in order", async () => {
  const { asked, data } = api((offset, limit) => ({ ids: all.slice(offset, offset + Math.min(limit ?? 3, 3)), total: 7 }));
  const result = await data.listRecords("articles", { sort: { key: "title", direction: "asc" } });
  assert.deepEqual(result.records.map(({ id }) => id), all);
  assert.equal(result.total, 7);
  assert.equal(asked.length, 3);
  assert.ok(asked.every((query) => query.includes("sortKey=title") && query.includes("partial=1")));
});

test("an item saved while the parts load isn't left out, and a list that shrinks still ends", async () => {
  let order = ["a", "b", "c", "d"];
  const moved = api((offset) => {
    const ids = order.slice(offset, offset + 2);
    order = ["d", "a", "b", "c"]; // A colleague saves the oldest one, and the list is newest first.
    return { ids, total: 4 };
  });
  const list = await moved.data.listRecords("articles");
  assert.deepEqual(list.records.map(({ id }) => id), ["d", "a", "b", "c"]);
  assert.equal(list.total, 4);
  // One that keeps moving doesn't keep the list waiting, and the total says that it's short.
  const moving = api((offset) => offset === 0 ? { ids: ["a", "b"], total: 4 } : { ids: ["b", "c"], total: 4 });
  const short = await moving.data.listRecords("articles");
  assert.deepEqual([short.records.length, short.total, moving.asked.length], [3, 4, 4]);
  const shrunk = api((offset) => offset === 0 ? { ids: ["a", "b"], total: 4 } : { ids: [], total: 2 });
  assert.equal((await shrunk.data.listRecords("articles")).records.length, 2);
});

test("one large item first doesn't make every part that small", async () => {
  const { asked, data } = api((offset, limit) => ({ ids: all.slice(offset, offset + (limit ?? 1)), total: 7 }));
  assert.equal((await data.listRecords("articles")).records.length, 7);
  assert.equal(asked.length, 2);
});

test("one page, and a list that fits, take one request", async () => {
  const { asked, data } = api((offset, limit) => ({ ids: all.slice(offset, limit === null ? undefined : offset + limit), total: 7 }));
  assert.equal((await data.listRecords("articles", { limit: 2, offset: 2 })).records.length, 2);
  assert.equal((await data.listRecords("articles")).records.length, 7);
  assert.deepEqual(asked, ["?limit=2&offset=2", "?partial=1"]);
});
