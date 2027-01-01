import { visitSourceDetails } from "@three-acts/sdk/analytics";
import type { CmsCollectionSummary, CmsField, CmsRecord, CmsRecordValue, PublishStatus } from "../cms/types";
import { localNow } from "@three-acts/sdk/forms";
import { submissionList } from "./form-submission";
import { bookingForm, bookingOf, compareBookings } from "./bookings";
import { getRecordTitle } from "./records";

/** Bookings have two of their own: a cancelled one leaves the list, but it is kept. */
export type RecordStatusFilter = "all" | PublishStatus | "cancelled" | "everything";
/** `modified-desc` is every list's usual order. For bookings that is their own date, with the next one first. */
export type RecordSort = "modified-desc" | "name-asc" | "name-desc" | "created-desc";

/** Only records whose `key` field holds `value`, e.g. form submissions from one form. */
export type RecordFieldFilter = { key: string; value: string };

export type RecordQuery = {
  search: string;
  status: RecordStatusFilter;
  sort: RecordSort;
  field?: RecordFieldFilter | null;
};

export const defaultRecordQuery: RecordQuery = {
  search: "",
  status: "all",
  sort: "modified-desc"
};

const titleCollator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** The name a reference value is shown as (e.g. an author slug → "Maya Rosenberg"), or null when unknown. */
export type ReferenceLabelResolver = (field: CmsField, value: CmsRecordValue) => string | null;

function recordMatchesSearch(collection: CmsCollectionSummary, record: CmsRecord, query: string, resolveReference?: ReferenceLabelResolver): boolean {
  if (!query || getRecordTitle(collection, record).toLowerCase().includes(query)) {
    return true;
  }

  // Search what the table shows: a reference matches by its label too.
  if (resolveReference) {
    for (const field of collection.fields) {
      if (!("reference" in field) || !field.reference) continue;
      const label = resolveReference(field, record.values[field.key]);
      if (label && label.toLowerCase().includes(query)) return true;
    }
  }

  // Search each field independently. A query must not span unrelated fields,
  // and boolean flags must not make "true" match nearly every item.
  // Someone who only opened /contact didn't write "contact", so the pages behind a record aren't searched.
  return Object.entries(record.values).some(([key, value]) => typeof value !== "boolean" && value !== null && value !== undefined &&
    (key === "visitSource" ? visitSourceDetails(value) : String(value)).toLowerCase().includes(query));
}

/** Forms lists spam apart from every form's own messages. */
export function matchesField(record: CmsRecord, { key, value }: RecordFieldFilter): boolean {
  return (key === "form" ? submissionList(record) : String(record.values[key] ?? "")) === value;
}

function hasStatus(record: CmsRecord, status: RecordStatusFilter): boolean {
  const booking = bookingOf(record);
  if (status === "everything") return true;
  if (booking) return (booking.status === "cancelled") === (status === "cancelled");
  return status === "all" || record.publishStatus === status;
}

function timestamp(value: string): number {
  const parsed = Date.parse(value);
  // Legacy or imported items may lack valid dates. Keep them at the end of a
  // newest-first view rather than allowing NaN to corrupt the comparator.
  return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
}

/** A provider-independent view over records; never changes the input array. */
export function queryRecords(collection: CmsCollectionSummary, records: readonly CmsRecord[], query: RecordQuery, resolveReference?: ReferenceLabelResolver): CmsRecord[] {
  const search = query.search.trim().toLowerCase();
  const field = query.field;
  const matches = records.filter((record) =>
    hasStatus(record, query.status) &&
    (!field || matchesField(record, field)) &&
    recordMatchesSearch(collection, record, search, resolveReference)
  );

  const booked = field && bookingForm(collection, field.value, matches);
  if (booked && query.sort === "modified-desc") {
    const now = localNow(booked.timeZone);
    return matches.sort((left, right) => compareBookings(left, right, now));
  }

  // ECMAScript's stable sort retains the source order when values are equal.
  // This avoids rows jumping unexpectedly when an editor changes the view.
  return matches.sort((left, right) => {
    if (query.sort === "name-asc" || query.sort === "name-desc") {
      const result = titleCollator.compare(getRecordTitle(collection, left), getRecordTitle(collection, right));
      return query.sort === "name-desc" ? -result : result;
    }

    const key = query.sort === "created-desc" ? "createdAt" : "modifiedAt";
    const leftTime = timestamp(left[key]);
    const rightTime = timestamp(right[key]);
    return leftTime === rightTime ? 0 : leftTime > rightTime ? -1 : 1;
  });
}
