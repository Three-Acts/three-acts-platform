import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createRestCmsBackend } from "../src/cms/rest-backend";
import type { CmsRecord } from "../src/cms/types";
import { journalWarning } from "../src/lib/journal-warning";
import { createWorkspaceController } from "../src/workspace/controller";

const readers = [{ name: "South edition", slug: "south" }];
const tick = () => new Promise((done) => setImmediate(done));

function fixture(warn = true) {
  const writes: string[] = [];
  const rows = ["single", "bulk", "first", "second"].map((id): CmsRecord => ({
    id, publishStatus: "published", createdAt: "c", modifiedAt: "v1", values: { title: id }, liveValues: { title: id }
  }));
  const backend = createRestCmsBackend({
    async apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
      const url = new URL(path, "https://example.test");
      const id = url.pathname.split("/").at(-1);
      const row = rows.find((item) => item.id === id);
      if (!init?.method) {
        if (id === "collections") return [{
          id: "articles", label: "Articles", mode: "editorial", titleField: "title",
          fields: [{ key: "title", label: "Title", type: "text" }], listColumns: [], count: rows.length, queuedCount: 0
        }] as T;
        if (id === "records") return { records: rows, total: rows.length } as T;
        assert.ok(row);
        return structuredClone(row) as T;
      }
      assert.equal(url.searchParams.get("journalDelivery"), "1");
      writes.push(init.method + " " + id);
      const result = (committed: unknown) => (warn ? { committed, journalRebuildFailures: readers } : committed) as T;
      if (init.method === "DELETE") {
        assert.ok(row);
        rows.splice(rows.indexOf(row), 1);
        return result({ deleted: true });
      }
      throw new Error("Only a deletion takes an item off the website at once.");
    }
  });
  const controller = createWorkspaceController(backend);
  return { ...controller, writes };
}

test("withdrawal failures replace deletion success and never repeat mutations", async () => {
  const { actions, store, writes } = fixture();
  const warning = { journalRebuildFailures: readers };
  actions.collections.load();
  await tick();
  actions.list.load("articles");
  await tick();
  await actions.list.deleteRecords(["first", "second"]);
  assert.equal(store.get().list.records.length, 2);
  assert.deepEqual(store.get().notice, warning);
  assert.equal(store.get().error, null);
  assert.deepEqual(writes, ["DELETE first", "DELETE second"]);
  const toast = journalWarning("cedar", readers, "withdraw");
  assert.equal(toast.tone, "warning");
  assert.equal(toast.duration, undefined);
  assert.match(toast.title, /may still be public/);
  assert.match(toast.description!, /Rebuild site.*Production/);
  assert.match(renderToStaticMarkup(toast.content), /href="\/workspaces\/cedar\/south#settings\/publishing"/);
});

test("a confirmed or legacy deletion still gives the usual confirmation", async () => {
  const { actions, store, writes } = fixture(false);
  actions.collections.load();
  await tick();
  await actions.list.deleteRecords(["first"]);
  assert.match(String(store.get().notice), /Deleted/);
  assert.deepEqual(writes, ["DELETE first"]);
});
