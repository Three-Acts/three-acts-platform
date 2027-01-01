import { readTranslations, TRANSLATIONS } from "../../contracts/cms/index.js";
import { followsStock, stockState } from "../../contracts/commerce/index.js";
import { hasPublishWorkflow, isComputedField } from "./columns.js";
import type { CmsCollection, CmsField, CmsRecord, CmsRecordValue, PublishStatus } from "./types.js";
import { parseMultipleValue, parseObjectValue } from "./structured.js";
import { defaultValueForField } from "./validation.js";

/** Field-by-field equality where missing, null and "" are the same empty value. */
export function sameRecordValues(a: Record<string, CmsRecordValue>, b: Record<string, CmsRecordValue>): boolean {
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if ((a[key] ?? "") !== (b[key] ?? "")) return false;
  }
  return true;
}

/**
 * A field's value in one form, so two copies of it can be compared. A field
 * added since the last publish has no live value, while a save writes its empty
 * default. The database returns a date with an offset, while a save writes it
 * in UTC. Lists and groups are compared by what their own fields hold. A
 * stock count, and the state that follows it, is never an unpublished change.
 */
export function comparableFieldValue(field: CmsField, value: CmsRecordValue | undefined): CmsRecordValue {
  if (field.type === "number" && field.commerce === "inventory") return 0;
  if (field.type === "select" && field.commerce === "availability" && followsStock(value)) return "in_stock";
  try {
    if (field.cardinality === "multiple") {
      return JSON.stringify(parseMultipleValue(value).map((item) => comparableFieldValue({ ...field, cardinality: "single" }, item)));
    }
    if (field.type === "object") {
      const item = parseObjectValue(value);
      return item ? JSON.stringify([item.id, ...field.fields.map((child) => comparableFieldValue(child, item.values[child.key]))]) : "";
    }
  } catch {
    return value ?? ""; // Not a list or group any more, so compare it as stored.
  }
  if (value === undefined || value === null || value === "") return defaultValueForField(field);
  if (field.type === "translations") {
    const sorted = (values: object) => Object.entries(values).sort(([a], [b]) => (a < b ? -1 : 1));
    return JSON.stringify(sorted(readTranslations({ [TRANSLATIONS]: value })).map(([language, translated]) => [language, sorted(translated)]));
  }
  const time = field.type === "datetime" ? Date.parse(String(value)) : NaN;
  return Number.isNaN(time) ? value : time;
}

/**
 * Whether an item holds what its live copy holds. A live value whose field has
 * since been removed is not a change. Nor is a calculated value: it follows
 * other fields, and one added since the last publish has no live value.
 */
function matchesLive(collection: CmsCollection, values: Record<string, CmsRecordValue>, live: Record<string, CmsRecordValue>): boolean {
  const known = new Set(collection.fields.map(({ key }) => key));
  return collection.fields.every((field) => isComputedField(field) || values[field.key] === live[field.key] ||
    comparableFieldValue(field, values[field.key]) === comparableFieldValue(field, live[field.key])) &&
    Object.keys(values).every((key) => known.has(key) || (values[key] ?? "") === (live[key] ?? ""));
}

/**
 * A product's saved and live copy hold one stock count, and their state follows
 * it. The database does the same in `cms_product_stock`.
 */
export function withStock<T extends Pick<CmsRecord, "values" | "liveValues">>(collection: CmsCollection, record: T): T {
  if (collection.id !== "products") return record;
  const inventory = record.values.inventory || 0;
  const follow = (values: CmsRecord["values"]) => ({ ...values, inventory, availability: stockState(values.availability, inventory) });
  return { ...record, values: follow(record.values), ...(record.liveValues && { liveValues: follow(record.liveValues) }) };
}

/**
 * The publish model on save (see `PublishStatus`), shared by every data
 * store and the mock adapter so they cannot drift. Clients never set
 * `published` or `liveValues` directly:
 * - no publish workflow: the stored status stays and there is no snapshot;
 * - "not_published": a live item waits for the next publish to come off the
 *   site ("queued_to_unpublish", the snapshot is kept until then); one that
 *   isn't live is simply not published;
 * - "queued_to_publish": stays queued, the snapshot is kept until promoted;
 * - otherwise ("published" echoed back, or "draft"): "published" when the
 *   values match the live snapshot, else "draft" (the site keeps the snapshot).
 */
export function resolveSavedStatus(
  collection: CmsCollection,
  stored: Pick<CmsRecord, "publishStatus" | "liveValues">,
  requested: PublishStatus | undefined,
  values: Record<string, CmsRecordValue>
): Pick<CmsRecord, "publishStatus" | "liveValues"> {
  if (!hasPublishWorkflow(collection)) {
    return { publishStatus: stored.publishStatus, liveValues: null };
  }

  const liveValues = stored.liveValues ?? null;
  const status = requested ?? stored.publishStatus;

  if (status === "not_published" || status === "queued_to_unpublish") {
    return { publishStatus: liveValues ? "queued_to_unpublish" : "not_published", liveValues };
  }
  if (status === "queued_to_publish") return { publishStatus: "queued_to_publish", liveValues };
  return { publishStatus: liveValues && matchesLive(collection, values, liveValues) ? "published" : "draft", liveValues };
}

/** Waiting for the next publish, to go on the site or to come off it. */
export function isQueued({ publishStatus }: Pick<CmsRecord, "publishStatus">): boolean {
  return publishStatus === "queued_to_publish" || publishStatus === "queued_to_unpublish";
}

/** Whether the next publish takes this item off the site. */
export function isLeaving({ publishStatus }: Pick<CmsRecord, "publishStatus">): boolean {
  return publishStatus === "queued_to_unpublish";
}

/** What a queued or selected item becomes at a publish. */
export function publishedState(record: Pick<CmsRecord, "publishStatus" | "values">): Pick<CmsRecord, "publishStatus" | "liveValues"> {
  return isLeaving(record)
    ? { publishStatus: "not_published", liveValues: null }
    : { publishStatus: "published", liveValues: { ...record.values } };
}
