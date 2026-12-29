import type { ApiFetch } from "@three-acts/sdk/auth";
import { cmsApiPaths, defaultValueForField, hasPublishWorkflow, readTranslations } from "./types";
import type { CmsCollection, CmsField, CmsRecord, CmsRecordValue } from "./types";

export type RecordVersion = {
  id: string;
  createdAt: string;
  /** Only editable fields that the server can restore for this viewer. */
  values: CmsRecord["values"];
};

export type VersionPage = { versions: RecordVersion[]; hasMore: boolean };
export type VersionHistory = {
  list: (collectionId: string, recordId: string, offset: number, signal?: AbortSignal) => Promise<VersionPage>;
  restore: (collectionId: string, recordId: string, versionId: string, expectedModifiedAt: string) => Promise<CmsRecord>;
};

export function hasVersionHistory(collection: CmsCollection & { versionHistory?: boolean }) {
  if (collection.versionHistory === false) return false;
  return hasPublishWorkflow(collection) || collection.id === "discount-codes" || collection.id === "redirect-rules";
}

/** `language` is empty for the original. */
export type VersionChange = { field: CmsField; language: string; current?: CmsRecordValue; previous?: CmsRecordValue };

/** What restoring a version would change, with each language's words on their own. */
export function versionChanges(collection: CmsCollection, current: CmsRecord["values"], previous: CmsRecord["values"]): VersionChange[] {
  const known = collection.fields.filter(({ key }) => Object.hasOwn(previous, key));
  const original = known.filter((field) => field.type !== "translations")
    .map((field) => ({ field, language: "", current: current[field.key], previous: previous[field.key] }))
    .filter((change) => (change.current ?? defaultValueForField(change.field)) !== change.previous);
  // A version from before the site had other languages leaves them as they are.
  if (!known.some(({ type }) => type === "translations")) return original;
  const [now, then] = [current, previous].map(readTranslations);
  return [...original, ...[...new Set([...Object.keys(now), ...Object.keys(then)])].flatMap((language) => collection.fields
    .map((field) => ({ field, language, current: now[language]?.[field.key], previous: then[language]?.[field.key] }))
    .filter((change) => change.current !== change.previous))];
}

export function restVersionHistory(apiFetch: ApiFetch): VersionHistory {
  const path = (collectionId: string, id: string) => `${cmsApiPaths.record(collectionId, id)}/history` as const;
  return {
    list: (collectionId, id, offset, signal) =>
      apiFetch<VersionPage>(`${path(collectionId, id)}?offset=${offset}`, { signal, cache: "no-store" }),
    async restore(collectionId, id, versionId, expectedModifiedAt) {
      const { record } = await apiFetch<{ record: CmsRecord }>(path(collectionId, id), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ versionId, expectedModifiedAt })
      });
      return record;
    }
  };
}
