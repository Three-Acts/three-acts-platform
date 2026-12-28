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

test("an item that moves between two parts is listed once, and a list that shrinks still ends", async () => {
  const moved = api((offset) => offset === 0 ? { ids: ["a", "b"], total: 4 } : { ids: ["b", "c"], total: 4 });
  assert.deepEqual((await moved.data.listRecords("articles")).records.map(({ id }) => id), ["a", "b", "c"]);
  const shrunk = api((offset) => offset === 0 ? { ids: ["a", "b"], total: 4 } : { ids: [], total: 2 });
  assert.equal((await shrunk.data.listRecords("articles")).records.length, 2);
});

test("one page, and a list that fits, take one request", async () => {
  const { asked, data } = api((offset, limit) => ({ ids: all.slice(offset, limit === null ? undefined : offset + limit), total: 7 }));
  assert.equal((await data.listRecords("articles", { limit: 2, offset: 2 })).records.length, 2);
  assert.equal((await data.listRecords("articles")).records.length, 7);
  assert.deepEqual(asked, ["?limit=2&offset=2", "?partial=1"]);
});
