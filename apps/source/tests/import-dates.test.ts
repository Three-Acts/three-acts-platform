import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseCsv } from "../src/lib/csv.ts";
import { dateInOrder, importDateColumns, importedDates, importedDateText } from "../src/lib/import-dates.ts";
import { autoMapColumns, DATE_ORDER_NEEDED, previewImport, withoutSkippedRows } from "../src/lib/import-preview.ts";
import type { CmsCollection, CmsField, DateOrder } from "../src/cms/types.ts";

const collection = {
  id: "custom-fixtures", label: "Fixtures", tableName: "custom_fixtures", mode: "editorial", titleField: "title", listColumns: [],
  fields: [
    { key: "title", label: "Title", type: "text" },
    { key: "starts", label: "Starts", type: "datetime" },
    { key: "closes", label: "Closes", type: "datetime" },
    { key: "days", label: "Days", type: "datetime", cardinality: "multiple" }
  ] as CmsField[]
} as CmsCollection;

function open(csv: string, chosen: Record<string, DateOrder> = {}) {
  const table = parseCsv(csv);
  const mapping = autoMapColumns(table.headers, collection);
  const columns = importDateColumns(table, collection.fields, mapping, chosen);
  const dateOrders = Object.fromEntries(columns.map(({ fieldKey, order }) => [fieldKey, order]));
  return { table, columns, preview: previewImport(table, collection, mapping, [], undefined, { dateOrders }) };
}

describe("dates in an import", () => {
  it("asks when the file can't say, and imports nothing until someone answers", () => {
    const csv = "title,starts\nDerby,01/02/2027\nFinal,05/03/2027 19:30\n";
    const { columns: [column], preview } = open(csv);
    assert.equal(column.order, undefined);
    assert.deepEqual(column.orders, ["day-first", "month-first"]);
    assert.equal(column.sample, "01/02/2027");
    assert.deepEqual(preview.issues.map(({ row, message }) => [row, message]), [[2, DATE_ORDER_NEEDED], [3, DATE_ORDER_NEEDED]]);

    const dayFirst = open(csv, { starts: "day-first" }).preview;
    assert.deepEqual(dayFirst.issues, []);
    assert.equal(dayFirst.rows[0].starts, "2027-02-01T00:00:00.000Z");
    assert.equal(dayFirst.rows[1].starts, "2027-03-05T19:30:00.000Z");
    assert.equal(open(csv, { starts: "month-first" }).preview.rows[0].starts, "2027-01-02T00:00:00.000Z");
  });

  it("takes the only order the dates allow, and names the date that settled it", () => {
    const { columns: [column], preview } = open("title,starts\nA,01/02/2027\nB,13/02/2027\nC,31/02/2027\n");
    assert.equal(column.order, "day-first");
    assert.deepEqual(column.proof, { value: "13/02/2027", row: 3 });
    assert.deepEqual(column.unread, { "day-first": 1, "month-first": 2 });
    assert.equal(column.open, 1);
    // An impossible date says nothing about the order, and is a problem on its own row.
    assert.deepEqual(preview.issues, [{ row: 4, field: "Starts", message: "“31/02/2027” doesn’t exist: February 2027 has 28 days. Correct it in your spreadsheet and replace the file, or turn on “Skip this row”." }]);
    assert.equal(open("title,starts\nA,01/02/2027\nB,02/13/2027\n").columns[0].order, "month-first");
  });

  it("lets a person overrule it, and points out every row that no longer fits", () => {
    const { columns: [column], preview } = open("title,starts\nA,01/02/2027\nB,13/02/2027\n", { starts: "month-first" });
    assert.equal(column.order, "month-first");
    assert.equal(column.proof, undefined);
    assert.deepEqual(preview.issues, [{ row: 3, field: "Starts", message: "“13/02/2027” isn’t a real date with the month first. Correct it in your spreadsheet and replace the file, or turn on “Skip this row”." }]);
  });

  it("doesn't choose between dates that disagree", () => {
    const { columns: [column] } = open("title,starts\nA,13/02/2027\nB,02/13/2027\n");
    assert.equal(column.order, undefined);
    assert.deepEqual(column.clash, [{ value: "13/02/2027", row: 2, order: "day-first" }, { value: "02/13/2027", row: 3, order: "month-first" }]);
  });

  it("answers for each column on its own, and offers year first only for two-digit years", () => {
    const { columns } = open("title,starts,closes\nA,13/02/2027,01/02/27\n");
    assert.deepEqual(columns.map(({ header, order, orders }) => [header, order, orders.length]), [["starts", "day-first", 2], ["closes", undefined, 3]]);
  });

  it("names a date that can't be read, whatever the order", () => {
    assert.deepEqual(open("title,starts\nA,31 June 2027\n").preview.issues, [{ row: 2, field: "Starts", message: "“31 June 2027” doesn’t exist: June 2027 has 30 days. Correct it in your spreadsheet and replace the file, or turn on “Skip this row”." }]);
  });

  it("says when text isn't a date at all", () => {
    assert.match(open("title,starts\nA,soon\n").preview.issues[0].message, /^“soon” isn’t a real date, or can’t be read\./);
  });

  it("asks nothing about dates that read one way, or columns that aren't imported", () => {
    const { columns, preview } = open("title,starts,when\nA,2027-02-01,01/02/2027\nB,1 Feb 2027,x\nC,,\n");
    assert.deepEqual(columns, []);
    assert.deepEqual(preview.issues, []);
    assert.deepEqual(preview.rows.map(({ starts }) => starts), ["2027-02-01T00:00:00.000Z", "2027-02-01T00:00:00.000Z", ""]);
  });

  it("takes no answer from a cell that can't be read", () => {
    for (const range of ["10-14/02/2027", "13/02/2027 to 15/02/2027", "13/02/2027 19:30-21:00"]) {
      const { columns: [column], preview } = open(`title,starts\nA,01/02/2027\nB,${range}\n`);
      assert.equal(column.order, undefined, range);
      assert.equal(preview.issues[0].message, DATE_ORDER_NEEDED);
    }
  });

  it("asks nothing when no date in the column can be read, and says what is wrong", () => {
    const { columns, preview } = open("title,starts\nA,01/02/2027 19:30-21:00\nB,31/02/2027\n");
    assert.deepEqual(columns, []);
    assert.deepEqual(preview.issues.map(({ message }) => message.split(".")[0]), ["“01/02/2027 19:30-21:00” isn’t a real date, or can’t be read", "“31/02/2027” isn’t a real date, or can’t be read"]);
  });

  it("reads lists of dates the same way", () => {
    const csv = 'title,days\nA,"[""01/02/2027"",""02/02/2027""]"\n';
    assert.equal(open(csv).columns[0].order, undefined);
    assert.equal(open(csv).preview.issues.length, 1);
    const { preview, table } = open(csv, { days: "day-first" });
    assert.equal(preview.rows[0].days, '["2027-02-01T00:00:00.000Z","2027-02-02T00:00:00.000Z"]');
    assert.equal(importedDates(collection.fields[3], String(preview.rows[0].days), table.rows[0].days, "UTC"), "Mon, 1 February 2027 · Tue, 2 February 2027");
  });

  it("keeps the answer when the row that gave it is skipped", () => {
    const table = parseCsv("title,starts\nA,01/02/2027\nB,13/02/2027\n");
    const mapping = autoMapColumns(table.headers, collection);
    const [{ order }] = importDateColumns(table, collection.fields, mapping, {});
    assert.equal(previewImport(withoutSkippedRows(table, new Set([1])), collection, mapping, [], undefined, { dateOrders: { starts: order } }).rows[0].starts, "2027-02-01T00:00:00.000Z");
  });

  it("writes a date in words, as a day unless the file gives a time", () => {
    assert.equal(dateInOrder("01/02/2027", "day-first"), "Mon, 1 February 2027");
    assert.equal(dateInOrder("01/02/2027", "month-first"), "Sat, 2 January 2027");
    assert.equal(dateInOrder("13/02/2027", "month-first"), null);
    assert.equal(importedDateText("not a date", "not a date", "UTC"), "not a date");
  });

  it("stores and shows days and times on the site's clock", () => {
    for (const [timeZone, day, evening] of [
      ["Africa/Johannesburg", "2027-01-31T22:00:00.000Z", "2027-02-01T17:30:00.000Z"],
      ["America/New_York", "2027-02-01T05:00:00.000Z", "2027-02-02T00:30:00.000Z"]
    ]) {
      const table = parseCsv("title,starts\nA,01/02/2027\nB,01/02/2027 19:30\n");
      const { rows, issues } = previewImport(table, collection, autoMapColumns(table.headers, collection), [], undefined, { dateOrders: { starts: "day-first" }, timeZone });
      assert.deepEqual(issues, []);
      assert.deepEqual(rows.map(({ starts }) => starts), [day, evening]);
      assert.equal(importedDateText(day, "01/02/2027", timeZone), "Mon, 1 February 2027");
      assert.equal(importedDateText(evening, "01/02/2027 19:30", timeZone), "Mon, 1 February 2027 at 19:30");
      assert.equal(dateInOrder("01/02/2027 19:30", "day-first", timeZone), "Mon, 1 February 2027 at 19:30");
    }
  });
});
