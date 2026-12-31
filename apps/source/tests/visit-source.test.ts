import assert from "node:assert/strict";
import test from "node:test";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { collectionRegistry, type CmsCollection, type CmsRecord } from "@three-acts/authoring/cms";
import { visitSourceRows } from "../src/components/analytics/visit-source-rows.tsx";
import { recordsToCsv } from "../src/lib/export-records.ts";
import { orderEditorFields } from "../src/lib/order-editor.ts";

const rows = (visit: unknown) => visitSourceRows(JSON.stringify(visit)).map(({ label, value }) =>
  `${label}: ${renderToStaticMarkup(createElement(Fragment, null, value)).replace(/<li[^>]*>|<(?:div|ol)[^>]*>|<\/span><span/g, " $&").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()}`);

test("each ad is shown with the pages it led to", () => {
  assert.deepEqual(rows({
    ads: [
      { source: "facebook", medium: "paid", campaign: "summer-sale", day: "2026-12-01", after: 1 }, { source: "flyer", medium: "qr", after: 2 },
      { source: "google", medium: "cpc", term: "<b>dinner</b>", after: 4 }
    ],
    pages: ["/zu", "/menu", "/shop/braai-kit", "/faq", "/contact"]
  }), [
    "Before that: Visited: Home (zu)",
    "First came from: Facebook ad · 1 Dec 2026 Campaign: summer-sale Visited: Menu",
    "Then came from: Flyer Type: qr Visited: Braai kit → FAQ",
    "Last came from: Google ad Keyword: &lt;b&gt;dinner&lt;/b&gt; Visited: Contact"
  ]);
});

test("without an ad it names the website, or says that it isn't known", () => {
  assert.deepEqual(rows({ referrer: "news.example", pages: ["/2026/12", "/caf%C3%A9-notes"] }), ["Came from: news.example Visited: /2026/12 → Café notes"]);
  assert.match(rows({ day: "2026-12-01", pages: ["/"] })[0], /^Came from: Not known · 1 Dec 2026 They may .* Visited: Home$/);
  assert.deepEqual(rows({}), []);
  assert.deepEqual(visitSourceRows(undefined), []);
});

test("a long visit starts folded, with every page counted", () => {
  const pages = Array.from({ length: 20 }, (_, index) => `/page-${index + 1}`);
  assert.match(rows({ pages, skipped: 4 })[0], /Visited 24 pages · ?Show pages ?Page 1 → … → Page 18 → Page 19 → Page 20$/);
});

test("an export has a column to read, and only when a record came with it", () => {
  const orders = collectionRegistry.find(({ id }) => id === "orders") as CmsCollection;
  const order = (visitSource: string): CmsRecord => ({ id: "1", values: { visitSource }, liveValues: null, publishStatus: "not_published", createdAt: "c", modifiedAt: "m" });
  const csv = recordsToCsv(orders, [order(JSON.stringify({ ads: [{ source: "google", medium: "cpc", campaign: "spring" }] }))]);
  assert.match(csv.split("\n")[0], /cameFrom/);
  assert.match(csv, /Google ad \(spring\)/);
  assert.doesNotMatch(recordsToCsv(orders, [order("")]), /cameFrom/);
  assert.ok(!orderEditorFields(orders.id, orders.fields).some(({ key }) => key === "visitSource"), "the order shows it in a section of its own");
});
