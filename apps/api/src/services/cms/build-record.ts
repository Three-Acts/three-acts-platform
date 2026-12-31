import type { CmsCollection, CmsRecord } from "../../domains/cms-schema/index.js";
import { currentSite } from "../workspaces.js";

/**
 * Tells a website which clock its dates are on. The zone belongs to the site,
 * not to this record, so nobody can write it here. Without one it is left out.
 */
export function withSiteTimeZone(values: CmsRecord["values"]): CmsRecord["values"] {
  const timeZone = currentSite()?.forms?.timeZone;
  return timeZone ? { ...values, timeZone } : values;
}

/** Allow only declared fields for previews and staged builds. Never ship raw rows, live snapshots or analytics. */
export function buildRecord(collection: CmsCollection, row: CmsRecord, publishStatus = row.publishStatus): CmsRecord {
  const { id, createdAt, modifiedAt } = row;
  const values: CmsRecord["values"] = {};
  for (const { key } of collection.fields) {
    if (collection.id === "site-settings" && key.startsWith("analytics")) continue;
    if (Object.hasOwn(row.values, key)) values[key] = row.values[key];
  }
  return { id, publishStatus, createdAt, modifiedAt, values: collection.id === "site-settings" ? withSiteTimeZone(values) : values };
}
