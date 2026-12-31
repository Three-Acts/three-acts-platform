import { parseMultipleValue, possibleDateOrders, readDateTime, writesTime, type DateOrder } from "@three-acts/authoring/cms";
import type { CmsField } from "../cms/types";
import type { CsvTable } from "./csv";
import { IGNORE_COLUMN, type ImportMapping } from "./import-preview";

/** A column whose dates, like 01/02/2027, don't say which part comes first. */
export type ImportDateColumn = {
  fieldKey: string;
  /** The CSV column, which keeps its answer when it is mapped to another field. */
  header: string;
  /** The orders worth offering: day and month, and year where years have two digits. */
  orders: DateOrder[];
  /** The answer in use: the person's own, or the only one the column's dates allow. */
  order?: DateOrder;
  /** A date from the file to show the difference with. */
  sample: string;
  /** How many of the file's dates each order can't read, and how many read either way. */
  unread: Partial<Record<DateOrder, number>>;
  open: number;
  /** The date that settled it, when nobody had to choose. */
  proof?: { value: string; row: number };
  /** Two dates that no single order can read, when the file disagrees with itself. */
  clash?: Array<{ value: string; row: number; order: DateOrder }>;
};

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", weekday: "short" });
const dayInUtc = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", weekday: "short", timeZone: "UTC" });
const time = new Intl.DateTimeFormat("en-GB", { timeStyle: "short" });

/**
 * An imported date in words, "Mon, 1 February 2027", so a swapped day and
 * month can be seen. `cell` is what the file says: without a time the date is
 * a day, the same one everywhere.
 */
export function importedDateText(iso: string, cell: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return writesTime(cell) ? `${day.format(date)} at ${time.format(date)}` : dayInUtc.format(date);
}

/** The dates of an imported field in words. `value` is what will be stored for `cell`. */
export function importedDates(field: CmsField, value: string, cell: string): string {
  if (field.cardinality !== "multiple") return importedDateText(value, cell);
  const cells = cellDates(field, cell);
  return cellDates(field, value).map((iso, index) => importedDateText(iso, cells[index] ?? "")).join(" · ");
}

/** What a date from the file becomes in this order, in words, or null when it isn't a date that way. */
export function dateInOrder(value: string, order: DateOrder): string | null {
  const read = readDateTime(value, order);
  return "iso" in read ? importedDateText(read.iso, value) : null;
}

/** Every date a cell holds. */
function cellDates(field: CmsField, cell: string): string[] {
  if (field.cardinality !== "multiple") return [cell];
  try {
    return parseMultipleValue(cell).map(String);
  } catch {
    // Not a list. The row reports it.
    return [];
  }
}

/** The first two dates that can each be read one way only, and not the same way. */
function clashOf(dates: Array<{ value: string; row: number; orders: DateOrder[] }>): ImportDateColumn["clash"] {
  const settled = dates.flatMap(({ value, row, orders }) => orders.length === 1 ? [{ value, row, order: orders[0] }] : []);
  const other = settled.find(({ order }) => order !== settled[0].order);
  return other ? [settled[0], other] : [];
}

/**
 * The mapped date columns that need to know how their dates are written.
 * Dates that can be read one way only settle it for their column: 13/02/2027
 * has to be day first. Otherwise somebody has to say, and `chosen` (by column)
 * holds what they said, which always wins.
 */
export function importDateColumns(
  table: CsvTable, fields: readonly CmsField[], mapping: ImportMapping, chosen: Readonly<Record<string, DateOrder>>
): ImportDateColumn[] {
  return fields.flatMap((field) => {
    const header = field.type === "datetime" ? table.headers[Number(mapping[field.key] ?? IGNORE_COLUMN)] : undefined;
    if (header === undefined) return [];
    const dates = table.rows.flatMap((row, index) => cellDates(field, row[header] ?? "").flatMap((value) => {
      // A cell that can't be read in an order, such as a range of days, is no proof of it.
      const orders = possibleDateOrders(value)?.filter((order) => "iso" in readDateTime(value, order));
      return orders ? [{ value: value.trim(), row: table.rowNumbers[index], orders }] : [];
    }));
    if (!dates.length) return [];
    const orders: DateOrder[] = ["day-first", "month-first", ...(dates.some((date) => date.orders.includes("year-first")) ? ["year-first" as const] : [])];
    // A date that is wrong either way, like 31/02/2027, says nothing about the rest.
    const real = dates.filter((date) => date.orders.length);
    const shared = orders.filter((order) => real.every((date) => date.orders.includes(order)));
    const only = real.length && shared.length === 1 ? shared[0] : undefined;
    const proof = only && real.find((date) => date.orders.length === 1);
    const sample = real.find(({ value, orders: possible }) => possible.length > 1 && dateInOrder(value, possible[0]) !== dateInOrder(value, possible[1])) ?? real[0] ?? dates[0];
    return [{
      fieldKey: field.key, header, orders, order: chosen[header] ?? only, sample: sample.value,
      proof: proof && !chosen[header] ? { value: proof.value, row: proof.row } : undefined,
      unread: Object.fromEntries(orders.map((order) => [order, dates.filter((date) => !date.orders.includes(order)).length])),
      open: real.filter((date) => date.orders.length > 1).length,
      clash: real.length && !shared.length ? clashOf(real) : undefined
    }];
  });
}
