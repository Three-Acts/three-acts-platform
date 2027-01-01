import assert from "node:assert/strict";
import { test } from "node:test";
import { collectionRegistry, type CmsRecord } from "@three-acts/authoring/cms";
import { mockCmsBackend } from "../src/cms/mock-adapter.ts";
import { createWorkspaceController } from "../src/workspace/controller.ts";
import { selectDraftRecord, selectLastSavedRecord } from "../src/workspace/state.ts";
import { parseCsv } from "../src/lib/csv.ts";
import { autoMapColumns, previewImport } from "../src/lib/import-preview.ts";
import { productImport } from "../src/components/import/area-imports.ts";

const record: CmsRecord = {
  id: "consultation", createdAt: "", modifiedAt: "", publishStatus: "draft",
  values: { inventory: 1, availability: "low_stock" },
  liveValues: { inventory: 5, availability: "in_stock" }
};

test("preview preserves raw failures and gives blank and explicit zero the same draft count", () => {
  const collection = collectionRegistry.find(({ id }) => id === "products")!;
  const table = parseCsv("Title,Price,Stock\nConsultation,349.999,\nPlan,349.99,0\nClass,350,2\nBook,34,2.5\nPen,2,-1");
  const preview = previewImport(table, collection, autoMapColumns(table.headers, collection));
  assert.deepEqual(preview.issues.map(({ field, row }) => [field, row]), [["Price", 2], ["Inventory", 5], ["Inventory", 6]]);
  assert.deepEqual(preview.rows.slice(0, 3).map(row => [row.price, row.inventory]), [["349.999", 0], [349.99, 0], [350, 2]]);
  assert.match(productImport("USD").fieldCopy.inventory.help, /imports as 0/);
});

test("CSV promotion codes match both existing mixed-case promotions and each other", () => {
  const collection = collectionRegistry.find(({ id }) => id === "discount-codes")!;
  const table = parseCsv("Code,Discount type\nLAUNCH,percentage\n Straße ,percentage\nSTRASSE,percentage");
  const preview = previewImport(table, collection, autoMapColumns(table.headers, collection), [{ ...record, values: { code: " Launch " } }]);
  assert.deepEqual(preview.rows.map(row => row.code), ["LAUNCH", "STRASSE", "STRASSE"]);
  assert.deepEqual(preview.issues.map(({ field, row }) => [field, row]), [["Code", 2], ["Code", 4]]);
});

test("units sold while a product is open stay sold, also when stock is typed during a save", async () => {
  // The sample backend waits through window.setTimeout.
  (globalThis as { window?: unknown }).window ??= globalThis;
  const id = "product-web-app";
  const { data } = mockCmsBackend;
  const controller = createWorkspaceController(mockCmsBackend);
  const { session } = controller.actions;
  /** Another tab, or a buyer. */
  const sell = async (units: number) => {
    const current = await data.getRecord("products", id);
    await data.saveRecord("products", { ...current, values: { ...current.values, inventory: Number(current.values.inventory) - units } });
  };
  // The sample backend stamps every save. A real sale leaves the edit time alone.
  const save = data.saveRecord;
  const unstamped: typeof save = (collectionId, record, options) => save(collectionId, record, { ...options, expectedModifiedAt: undefined });
  data.saveRecord = unstamped;
  try {
    controller.actions.collections.load();
    await new Promise((resolve) => setTimeout(resolve, 400));
    controller.actions.collections.select("products");
    session.select(id);
    session.load("products", id);
    await new Promise((resolve) => setTimeout(resolve, 400));
    const count = () => selectDraftRecord(controller.store.get())?.values.inventory;
    const opened = Number(count());
    await sell(2);
    session.updateValue("title", "Web app, second edition");
    const saving = session.save();
    await new Promise((resolve) => setTimeout(resolve, 20));
    // Ten more, typed over the number still shown.
    session.updateValue("inventory", opened + 10);
    await saving;
    await session.save();
    assert.equal(count(), opened + 8);
    assert.equal((await data.getRecord("products", id)).liveValues?.inventory, opened + 8);
    assert.equal(selectLastSavedRecord(controller.store.get())?.publishStatus, "draft");
    // A notice says why the count isn't the one typed, and never without a reason.
    const notice = async (typed: number | null) => {
      controller.actions.clearNotice();
      session.updateValue("inventory", typed);
      await session.save();
      return (controller.store.get().notice as { description: string } | null)?.description;
    };
    await sell(3);
    assert.match(String(await notice(opened + 20)), new RegExp(`${opened + 20} is now ${opened + 17}`));
    assert.equal(await notice(null), undefined, "an emptied field is 0");
  } finally {
    data.saveRecord = save;
    await session.shutdown();
  }
});
