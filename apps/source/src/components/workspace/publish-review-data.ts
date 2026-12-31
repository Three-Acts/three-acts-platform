import { comparableFieldValue, readTranslations, shownStatus, type CmsCollectionSummary, type CmsDataAdapter, type CmsRecord, type ReviewedRecord } from "../../cms/types";
import { previousArticleSlugs } from "@three-acts/sdk/content";
import { getRecordTitle, hasPublishWorkflow } from "../../lib/records";

export type PublishChange = {
  addressChange?: { from: string; to: string; redirect: boolean };
  collection: CmsCollectionSummary;
  /** The languages that change, when it isn't only the original. That one is empty. */
  languages?: string[];
  title: string;
  id: string;
  /** Comes off the website, instead of going live. */
  leaving?: boolean;
  modifiedAt: string;
};

/** Never send expanded collection settings, titles or unsaved field data to the publisher. */
export function reviewedVersions(changes: PublishChange[]): ReviewedRecord[] {
  return changes.map(({ collection, id, modifiedAt }) => ({ collectionId: collection.id, id, modifiedAt }));
}

export function destinationUrl(value?: string): string | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    const local = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((url.protocol === "https:" || local) && !url.username && !url.password) return url.href;
  } catch {
    // Unconfigured or malformed links cannot be opened or selected.
  }
}

function changedLanguages(collection: CmsCollectionSummary, record: CmsRecord): Pick<PublishChange, "languages"> {
  const live = record.liveValues ?? {};
  const [now, before] = [record.values, live].map(readTranslations);
  const original = collection.fields.some((field) => field.type !== "translations" &&
    comparableFieldValue(field, record.values[field.key]) !== comparableFieldValue(field, live[field.key]));
  const others = [...new Set([...Object.keys(now), ...Object.keys(before)])].filter((language) => {
    const [words, liveWords] = [now[language] ?? {}, before[language] ?? {}];
    return Object.keys({ ...words, ...liveWords }).some((key) => words[key] !== liveWords[key]);
  });
  return others.length ? { languages: original ? ["", ...others] : others } : {};
}

function addressChange(collection: CmsCollectionSummary, record: CmsRecord): Pick<PublishChange, "addressChange"> {
  const from = collection.id === "articles" ? String(record.liveValues?.slug ?? "").trim() : "";
  const to = String(record.values.slug ?? "").trim();
  return from && to && from !== to
    ? { addressChange: { from: "/blog/" + from, to: "/blog/" + to, redirect: previousArticleSlugs(record.values.previousSlugs).includes(from) } }
    : {};
}

/** Some adapters ignore status filters. Advance by actual rows read, including unqueued ones. */
export async function loadQueuedChanges(data: Pick<CmsDataAdapter, "listCollections" | "listRecords">, signal: AbortSignal) {
  const collections = await data.listCollections();
  const queued = collections.filter((collection) => (hasPublishWorkflow(collection) || collection.id === "media-library") && collection.queuedCount > 0);
  const changes = await Promise.all(queued.map(async (collection) => {
    const rows = new Map<string, PublishChange>();
    const changed = new Error("The queue changed while it was loading. Try again.");
    for (const publishStatus of ["queued_to_publish", "queued_to_unpublish"] as const) {
      if (rows.size >= collection.queuedCount) break;
      let offset = 0;
      let total: number | undefined;
      do {
        signal.throwIfAborted();
        const page = await data.listRecords(collection.id, { publishStatus, offset, limit: 100 });
        total ??= page.total;
        if (total !== page.total || (!page.records.length && total > 0)) throw changed;
        for (const record of page.records) {
          if (record.publishStatus !== publishStatus) continue;
          if (rows.has(record.id)) throw changed;
          rows.set(record.id, {
            collection,
            ...(shownStatus(collection.id, record) === "queued_to_unpublish" ? { leaving: true } : { ...addressChange(collection, record), ...changedLanguages(collection, record) }),
            title: getRecordTitle(collection, record),
            id: record.id,
            modifiedAt: record.modifiedAt
          });
        }
        offset += page.records.length;
      } while (offset < total && rows.size < collection.queuedCount);
    }
    if (rows.size !== collection.queuedCount) throw changed;
    return [...rows.values()];
  }));
  return changes.flat().sort((a, b) => Date.parse(b.modifiedAt) - Date.parse(a.modifiedAt));
}
